import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const monitor = { id: "monitor-1", kind: "HTTP", url: "https://example.com/", timeoutMs: 1000, intervalSeconds: 60, enabled: true };
const probes = vi.hoisted(() => ({ release: [] as Array<() => void> }));

vi.mock("./db.js", () => ({
  prisma: {
    monitor: { findUnique: vi.fn(async () => monitor) },
    measurement: {
      create: vi.fn(async ({ data }: { data: object }) => ({ id: "measurement-1", ...data })),
      findMany: vi.fn(async () => [{ success: true }]),
    },
    outage: { findFirst: vi.fn(async () => null) },
  },
}));

vi.mock("./probe.js", () => ({
  probeHttp: vi.fn(() => {
    return new Promise((resolve) => probes.release.push(() => resolve({ success: true, latencyMs: 1, statusCode: 200 })));
  }),
}));

import { clearSchedule, scheduleMonitor, stopScheduler } from "./scheduler.js";

async function waitForProbe() {
  await vi.waitFor(() => expect(probes.release.length).toBe(1));
}

describe("monitor scheduling under overlapping requests", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    probes.release.length = 0;
  });
  afterEach(() => {
    stopScheduler();
    vi.useRealTimers();
  });

  it("keeps a single interval that pausing can stop after overlapping resumes", async () => {
    const first = scheduleMonitor(monitor.id);
    const second = scheduleMonitor(monitor.id);
    await waitForProbe();
    probes.release[0]();
    await Promise.all([first, second]);
    expect(vi.getTimerCount()).toBe(1);

    clearSchedule(monitor.id);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start an interval when the schedule is cleared during the first probe", async () => {
    const pending = scheduleMonitor(monitor.id);
    await waitForProbe();
    clearSchedule(monitor.id);
    probes.release[0]();
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start an interval when the scheduler stops during the first probe", async () => {
    const pending = scheduleMonitor(monitor.id);
    await waitForProbe();
    stopScheduler();
    probes.release[0]();
    await pending;
    expect(vi.getTimerCount()).toBe(0);
  });
});
