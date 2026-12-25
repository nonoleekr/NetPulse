import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { diagnoseRoute, routeCommand } from "./route-diagnostic.js";

describe("route diagnostics", () => {
  it("builds fixed, non-shell command arguments", () => {
    expect(routeCommand("win32").args("example.com;whoami", 8, 1000)).toEqual(["-d", "-h", "8", "-w", "1000", "example.com;whoami"]);
  });

  it("parses responsive and unknown hops", async () => {
    const child = Object.assign(new EventEmitter(), {
      killed: false,
      kill() { this.killed = true; return true; },
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    const promise = diagnoseRoute("example.com", { address: "192.0.2.9", maxHops: 3, timeoutMs: 1000, platform: "win32" }, (() => child) as never);
    child.stdout.emit("data", "  1    2 ms  192.0.2.1\r\n  2     *     *     Request timed out.\r\n");
    child.emit("close", 0);
    const result = await promise;
    expect(result.result.hops).toEqual([{ hop: 1, address: "192.0.2.1", latencyMs: 2, responsive: true }, { hop: 2, address: null, latencyMs: null, responsive: false }]);
    expect(child.killed).toBe(true);
  });

  it("traces the validated address instead of resolving the hostname again", async () => {
    const child = Object.assign(new EventEmitter(), {
      killed: false,
      kill() { this.killed = true; return true; },
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    const spawned: string[][] = [];
    const promise = diagnoseRoute("example.com", { address: "203.0.113.9", maxHops: 3, timeoutMs: 1000, platform: "win32" }, ((_command: string, args: string[]) => { spawned.push(args); return child; }) as never);
    child.stdout.emit("data", "  1    2 ms  203.0.113.9\r\n");
    child.emit("close", 0);
    const { result } = await promise;
    expect(spawned[0].at(-1)).toBe("203.0.113.9");
    expect(spawned[0]).not.toContain("example.com");
    expect(result.hostname).toBe("example.com");
    expect(result.reachedDestination).toBe(true);
  });

  it("returns an explicit unsupported error", async () => {
    await expect(diagnoseRoute("example.com", { address: "192.0.2.9", maxHops: 3, timeoutMs: 1000, platform: "aix" })).rejects.toThrow("unsupported");
  });

  function fakeProcess() {
    return Object.assign(new EventEmitter(), { killed: false, kill() { this.killed = true; return true; }, stdout: new EventEmitter(), stderr: new EventEmitter() });
  }

  it.each([
    ["win32", "Tracing route to 203.0.113.9 over a maximum of 3 hops\r\n\r\n  1     1 ms     2 ms     1 ms  192.168.1.1 \r\n  2    <1 ms    <1 ms    <1 ms  2001:db8::1 \r\n  3     8 ms     *        5 ms  203.0.113.9 \r\n", [1, 1, 8]],
    ["linux", "traceroute to 203.0.113.9 (203.0.113.9), 3 hops max\n 1  192.168.1.1  1.234 ms  1.1 ms  1.0 ms\n 2  2001:db8::1  0.5 ms  0.4 ms  0.6 ms\n 3  203.0.113.9  8.25 ms  8.1 ms  8.0 ms\n", [1.234, 0.5, 8.25]],
  ])("parses real three-sample %s output", async (platform, output, latencies) => {
    const child = fakeProcess();
    const promise = diagnoseRoute("example.com", { address: "203.0.113.9", maxHops: 3, timeoutMs: 1000, platform }, (() => child) as never);
    child.stdout.emit("data", output);
    child.emit("close", 0);
    const { result } = await promise;
    expect(result.hops.map((hop) => hop.address)).toEqual(["192.168.1.1", "2001:db8::1", "203.0.113.9"]);
    expect(result.hops.map((hop) => hop.latencyMs)).toEqual(latencies);
    expect(result.reachedDestination).toBe(true);
  });

  it("treats a nonzero exit as a failure even when it printed an error", async () => {
    const child = fakeProcess();
    const promise = diagnoseRoute("example.com", { address: "203.0.113.9", maxHops: 3, timeoutMs: 1000, platform: "linux" }, (() => child) as never);
    child.stderr.emit("data", "socket: Operation not permitted\n");
    child.emit("close", 1);
    await expect(promise).rejects.toThrow("failed");
  });
});
