import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentProbeTask } from "@netpulse/contracts";
import { executeTask } from "./probes.js";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: vi.fn() }));

const baseTask: AgentProbeTask = {
  id: "task", monitorId: "monitor", sessionGeneration: 1, kind: "HTTP", url: "", host: null, port: null, timeoutMs: 2_000,
  issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
};
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe("agent probe execution bounds", () => {
  it("enforces one overall HTTP task deadline with a local fixture", async () => {
    const server = createServer((_request, response) => setTimeout(() => response.end("late"), 250));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const task: AgentProbeTask = {
      id: "task-timeout", monitorId: "monitor-timeout", sessionGeneration: 1, kind: "HTTP",
      url: `http://127.0.0.1:${port}/`, host: null, port: null, timeoutMs: 20,
      issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 1_000).toISOString(),
    };
    const started = performance.now();
    const result = await executeTask(task, new AbortController().signal, true);
    expect(result).toMatchObject({ success: false, errorCode: "TIMEOUT" });
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("returns a failed probe when a redirect location is malformed", async () => {
    const server = createServer((_request, response) => response.writeHead(302, { location: "http://[" }).end());
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const result = await executeTask({ ...baseTask, url: `http://127.0.0.1:${port}/` }, new AbortController().signal, true);
    expect(result).toMatchObject({ success: false, errorCode: "PROBE_FAILED" });
  });

  it("pings the address that was checked, not the name", async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: "8.8.8.8", family: 4 }] as never);
    vi.mocked(execFile).mockImplementationOnce(((_file: string, _args: string[], _options: object, done: (error: null) => void) => done(null)) as never);
    const result = await executeTask({ ...baseTask, kind: "ICMP", host: "ping.test" }, new AbortController().signal);
    expect(result.success).toBe(true);
    const args = vi.mocked(execFile).mock.calls[0][1] as string[];
    expect(args.at(-1)).toBe("8.8.8.8");
    expect(args).not.toContain("ping.test");
  });

  it.each([200, 302])("stops downloading once it has the headers of a %s response", async (status) => {
    let endlessClosed: Promise<void> | undefined;
    const server = createServer((request, response) => {
      if (request.url === "/end") { response.end("done"); return; }
      endlessClosed = new Promise((resolve) => response.once("close", resolve));
      response.writeHead(status, { location: "/end" });
      const chunks = setInterval(() => response.write("x".repeat(1024)), 5);
      response.once("close", () => clearInterval(chunks));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const controller = new AbortController();
    const result = await executeTask({ ...baseTask, url: `http://127.0.0.1:${port}/` }, controller.signal, true);
    expect(result).toMatchObject({ success: true, statusCode: 200 });
    await endlessClosed;
  });

  it("settles at once when cancelled during a DNS lookup", async () => {
    vi.mocked(lookup).mockReturnValueOnce(new Promise(() => undefined) as never);
    const controller = new AbortController();
    const result = executeTask({ ...baseTask, url: "http://slow-dns.test/" }, controller.signal);
    controller.abort();
    await expect(result).resolves.toMatchObject({ success: false, errorCode: "CANCELLED" });
  });
});
