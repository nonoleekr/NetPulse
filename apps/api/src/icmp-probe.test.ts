import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "./config.js";
import { parseIcmpLatency, probeIcmp } from "./icmp-probe.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]) }));

describe("ICMP target checks", () => {
  const allowLocalTargets = config.allowLocalTargets;
  afterEach(() => { config.allowLocalTargets = allowLocalTargets; vi.mocked(spawn).mockReset(); });

  it("pings the address that was checked, not the name", async () => {
    vi.mocked(spawn).mockImplementationOnce((() => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
      setImmediate(() => { child.stdout.emit("data", Buffer.from("time=7 ms")); child.emit("close", 0); });
      return child;
    }) as never);
    expect(await probeIcmp("ping.test", 1_000)).toEqual({ success: true, latencyMs: 7 });
    expect((vi.mocked(spawn).mock.calls[0][1] as string[]).at(-1)).toBe("8.8.8.8");
  });

  it("does not ping a saved local target once local targets are off", async () => {
    config.allowLocalTargets = false;
    expect(await probeIcmp("127.0.0.1", 1_000)).toMatchObject({ success: false, errorCode: "DNS_ERROR" });
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("ICMP result normalization", () => {
  it("parses Windows-style response latency", () => {
    expect(parseIcmpLatency("Reply from 127.0.0.1: bytes=32 time<1ms TTL=128")).toBe(1);
  });

  it("parses summary latency", () => {
    expect(parseIcmpLatency("Average = 12ms")).toBe(12);
  });

  it("returns null for an unreachable response", () => {
    expect(parseIcmpLatency("Request timed out.")).toBeNull();
  });
});
