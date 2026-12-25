import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "./app.js";
import { prisma } from "./db.js";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe("monitor history", () => {
  let monitorId = "";
  beforeAll(async () => {
    const monitor = await prisma.monitor.create({ data: { name: "History", url: "https://history.test/", enabled: false } });
    monitorId = monitor.id;
    await prisma.measurement.createMany({
      data: [5, 4, 3, 2, 1].map((age) => ({ monitorId, startedAt: minutesAgo(age), completedAt: minutesAgo(age), success: true, latencyMs: age })),
    });
    // One more outage than the endpoint returns.
    await prisma.outage.createMany({
      data: Array.from({ length: 501 }, (_, index) => ({ monitorId, startedAt: minutesAgo(600 - index), endedAt: minutesAgo(599.5 - index), failureCount: 3 })),
    });
  });
  afterAll(async () => {
    await prisma.monitor.delete({ where: { id: monitorId } });
  });

  const latencies = async (page: number) => {
    const response = await request(app).get(`/api/monitors/${monitorId}/history?pageSize=2&page=${page}`);
    return response.body.data.measurements.map((item: { latencyMs: number }) => item.latencyMs);
  };

  it("starts with the newest readings, oldest first within a page", async () => {
    expect(await latencies(1)).toEqual([2, 1]);
    expect(await latencies(2)).toEqual([4, 3]);
    expect(await latencies(3)).toEqual([5]);
  });

  it("keeps the newest outages when there are too many to return", async () => {
    const response = await request(app).get(`/api/monitors/${monitorId}/history`);
    const starts = response.body.data.outages.map((item: { startedAt: string }) => Date.parse(item.startedAt));
    expect(starts).toHaveLength(500);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(Date.now() - starts.at(-1)!).toBeLessThan(101 * 60_000);
  });
});
