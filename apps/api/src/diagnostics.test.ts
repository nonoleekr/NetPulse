import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  validateHost: vi.fn(),
  diagnoseRoute: vi.fn(),
  diagnoseDns: vi.fn(),
}));

vi.mock("./target.js", () => ({ validateHost: mocks.validateHost, validateHttpTarget: vi.fn() }));
vi.mock("./route-diagnostic.js", () => ({ diagnoseRoute: mocks.diagnoseRoute }));

vi.mock("./dns-diagnostic.js", () => ({ diagnoseDns: mocks.diagnoseDns }));

vi.mock("./db.js", () => ({
  prisma: {
    monitor: { findUnique: mocks.findUnique },
    diagnosticRun: { create: mocks.create, update: mocks.update },
  },
}));

vi.mock("./config.js", () => ({
  config: {
    maxDiagnostics: 2,
    diagnosticTimeoutMs: 1000,
    diagnosticMaxHops: 3,
    diagnosticMaxRedirects: 1,
    maxResponseBytes: 1024,
  },
}));

import { runDiagnostic } from "./diagnostics.js";

describe("diagnostic orchestration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reserves capacity before asynchronous monitor lookup and releases it on failure", async () => {
    const pending: Array<(value: null) => void> = [];
    mocks.findUnique.mockImplementation(() => new Promise<null>((resolve) => pending.push(resolve)));

    const first = runDiagnostic("one", "DNS");
    const second = runDiagnostic("two", "DNS");
    await expect(runDiagnostic("three", "DNS")).rejects.toThrow("capacity is busy");

    pending.splice(0).forEach((resolve) => resolve(null));
    await expect(first).rejects.toThrow("Monitor not found");
    await expect(second).rejects.toThrow("Monitor not found");

    mocks.findUnique.mockResolvedValueOnce(null);
    await expect(runDiagnostic("four", "DNS")).rejects.toThrow("Monitor not found");
  });

  it("pins route diagnostics to the address that passed validation", async () => {
    const run = { id: "run-1", monitorId: "one", kind: "ROUTE", startedAt: new Date(), completedAt: new Date(), durationMs: 1, capability: "supported", resultJson: null, errorCode: null, errorMessage: null };
    mocks.findUnique.mockResolvedValueOnce({ id: "one", kind: "HTTP", url: "https://example.com/" });
    mocks.create.mockResolvedValueOnce(run);
    mocks.update.mockImplementationOnce(async ({ data }: { data: object }) => ({ ...run, ...data }));
    mocks.validateHost.mockResolvedValueOnce([{ address: "203.0.113.9", family: 4 }]);
    mocks.diagnoseRoute.mockResolvedValueOnce({ result: { kind: "ROUTE" }, durationMs: 1 });

    const diagnostic = await runDiagnostic("one", "ROUTE");

    expect(diagnostic.status).toBe("COMPLETED");
    expect(mocks.diagnoseRoute).toHaveBeenCalledWith("example.com", expect.objectContaining({ address: "203.0.113.9" }));
  });

  it("looks up the configured hostname of a TCP monitor, not its pinned address", async () => {
    const run = { id: "run-2", monitorId: "tcp", kind: "DNS", startedAt: new Date(), completedAt: null, durationMs: null, capability: "", resultJson: null, errorCode: null, errorMessage: null };
    mocks.findUnique.mockResolvedValueOnce({ id: "tcp", kind: "TCP", url: "db.example.com", host: "203.0.113.9", port: 5432 });
    mocks.create.mockResolvedValueOnce(run);
    mocks.update.mockImplementationOnce(async ({ data }: { data: object }) => ({ ...run, ...data }));
    mocks.validateHost.mockResolvedValueOnce([{ address: "203.0.113.9", family: 4 }]);
    mocks.diagnoseDns.mockResolvedValueOnce({ result: { kind: "DNS" }, durationMs: 1 });
    await runDiagnostic("tcp", "DNS");
    expect(mocks.diagnoseDns).toHaveBeenCalledWith("db.example.com", expect.any(Number), expect.anything());
  });

  it("cancels while hostname validation is still waiting", async () => {
    const run = { id: "run-3", monitorId: "one", kind: "ROUTE", startedAt: new Date(), completedAt: null, durationMs: null, capability: "", resultJson: null, errorCode: null, errorMessage: null };
    mocks.findUnique.mockResolvedValueOnce({ id: "one", kind: "HTTP", url: "https://example.com/" });
    mocks.create.mockResolvedValueOnce(run);
    mocks.update.mockImplementationOnce(async ({ data }: { data: object }) => ({ ...run, ...data }));
    const controller = new AbortController();
    mocks.validateHost.mockImplementationOnce(() => { queueMicrotask(() => controller.abort()); return new Promise(() => undefined); });
    expect((await runDiagnostic("one", "ROUTE", controller.signal)).status).toBe("CANCELLED");
  });
});
