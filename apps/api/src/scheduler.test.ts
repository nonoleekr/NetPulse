import { afterEach, describe, expect, it, vi } from "vitest";

const persisted: { value: boolean } = { value: false };
const monitor = {
  id: "monitor-1",
  url: "https://example.com/",
  timeoutMs: 1000,
  enabled: true,
};

vi.mock("./db.js", () => ({
  prisma: {
    monitor: {
      findUnique: vi.fn().mockResolvedValue(monitor),
    },
    measurement: {
      findMany: vi.fn().mockResolvedValue([{ success: true }]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockImplementation(async () => {
        persisted.value = true;
        return {
          id: "measurement-1",
          monitorId: monitor.id,
          completedAt: new Date("2026-11-01T00:00:00.000Z"),
          success: true,
          startedAt: new Date("2026-11-01T00:00:00.000Z"),
          latencyMs: 10,
          statusCode: 200,
          errorCode: null,
          errorMessage: null,
        };
      }),
    },
    diagnosticRun: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    agentTask: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    outage: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  },
}));

describe("measurement persistence and events", () => {
  afterEach(() => {
    persisted.value = false;
  });

  it("emits only after the measurement is persisted", async () => {
    const { measurementEvents } = await import("./measurement-events.js");
    const { runProbe } = await import("./scheduler.js");
    let observedPersisted = false;
    const listener = () => {
      observedPersisted = persisted.value;
    };
    measurementEvents.on("measurement.completed", listener);

    await runProbe(monitor.id, async () => ({
      success: true,
      latencyMs: 10,
      statusCode: 200,
    }));

    measurementEvents.off("measurement.completed", listener);
    expect(observedPersisted).toBe(true);
  });

  it("prunes old records and only closed outages", async () => {
    const { pruneHistory } = await import("./scheduler.js");
    const now = new Date("2026-11-30T00:00:00.000Z");
    await pruneHistory(now);
    const { prisma } = await import("./db.js");
    expect(prisma.measurement.deleteMany).toHaveBeenCalledWith({
      where: { completedAt: { lt: new Date("2026-10-31T00:00:00.000Z") } },
    });
    expect(prisma.diagnosticRun.deleteMany).toHaveBeenCalledWith({
      where: { startedAt: { lt: new Date("2026-10-31T00:00:00.000Z") } },
    });
    expect(prisma.agentTask.deleteMany).toHaveBeenCalledWith({
      where: { issuedAt: { lt: new Date("2026-10-31T00:00:00.000Z") } },
    });
    expect(prisma.outage.deleteMany).toHaveBeenCalledWith({
      where: { endedAt: { not: null, lt: new Date("2026-10-31T00:00:00.000Z") } },
    });
  });

  it("does not persist a completed probe after its monitor is deleted", async () => {
    const { prisma } = await import("./db.js");
    const { runProbe } = await import("./scheduler.js");
    vi.mocked(prisma.monitor.findUnique)
      .mockResolvedValueOnce(monitor as never)
      .mockResolvedValueOnce(null);
    const createCalls = vi.mocked(prisma.measurement.create).mock.calls.length;

    const result = await runProbe(monitor.id, async () => ({
      success: true,
      latencyMs: 10,
      statusCode: 200,
    }));

    expect(result).toBeNull();
    expect(prisma.measurement.create).toHaveBeenCalledTimes(createCalls);
  });
});
