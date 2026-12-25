import type { Measurement, Monitor } from "../types";

export type DemoOutage = { id: string; startedAt: string; endedAt: string | null; failureCount: number; reason: string | null };
export type DemoMonitor = Pick<Monitor, "id" | "name" | "kind" | "url" | "host" | "port" | "enabled" | "agentId"> & {
  /** Usual response time. The sample readings vary a little around it. */
  typicalLatencyMs: number;
  /** Oldest first. */
  measurements: Measurement[];
  outages: DemoOutage[];
};

const minute = 60_000;
const hour = 60 * minute;

let nextId = 1;
export const createId = (prefix: string) => `demo-${prefix}-${nextId++}`;

/** Looks random but gives the same number for the same input, so the demo looks alike on every visit. */
function wobble(seed: number) {
  const value = Math.sin(seed * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

export function createMeasurement(monitor: Pick<DemoMonitor, "kind" | "agentId" | "typicalLatencyMs">, at: number, success = true): Measurement {
  return {
    id: createId("measurement"),
    success,
    latencyMs: success ? Math.round(monitor.typicalLatencyMs * (0.85 + wobble(at / 1000) * 0.3)) : null,
    statusCode: success && monitor.kind === "HTTP" ? 200 : null,
    errorCode: success ? null : "TIMEOUT",
    completedAt: new Date(at).toISOString(),
    source: monitor.agentId ? "AGENT" : "LOCAL",
    agentId: monitor.agentId,
  };
}

/** One reading every 2 hours for 30 days, then one every 10 minutes for the last day. */
function sampleTimes(now: number) {
  const times: number[] = [];
  for (let ago = 30 * 24 * hour; ago > 24 * hour; ago -= 2 * hour) times.push(now - ago);
  for (let ago = 24 * hour - 10 * minute; ago > 0; ago -= 10 * minute) times.push(now - ago);
  return times;
}

type Story = {
  name: string;
  kind: Monitor["kind"];
  target: string;
  port?: number;
  latency: number;
  /** Response time at a given age, for a monitor that has become slower. */
  latencyAt?: (ago: number) => number;
  outages?: Array<{ startedAgo: number; endedAgo: number | null }>;
  /** Set when the monitor was paused this long ago. */
  pausedAgo?: number;
  remote?: boolean;
};

// example.com and 192.0.2.x are reserved for examples, so these can never be someone's real service.
const stories: Story[] = [
  { name: "Shop website", kind: "HTTP", target: "https://shop.example.com", latency: 210, latencyAt: (ago) => ago < 7 * hour ? 210 : 120 },
  { name: "Payments API", kind: "HTTP", target: "https://pay.example.com/health", latency: 95, outages: [{ startedAgo: 9 * hour, endedAgo: 8 * hour }, { startedAgo: 45 * minute, endedAgo: null }] },
  { name: "Orders database", kind: "TCP", target: "db.example.com", port: 5432, latency: 14 },
  { name: "Office router", kind: "ICMP", target: "192.0.2.1", latency: 4, remote: true },
  { name: "Old blog", kind: "HTTP", target: "https://blog.example.com", latency: 180, pausedAgo: 3 * 24 * hour },
];

export function createSampleMonitors(now: number): DemoMonitor[] {
  return stories.map((story) => {
    const monitor: DemoMonitor = {
      id: createId("monitor"),
      name: story.name,
      kind: story.kind,
      url: story.kind === "HTTP" ? story.target : "",
      host: story.kind === "HTTP" ? null : story.target,
      port: story.port ?? null,
      enabled: story.pausedAgo === undefined,
      agentId: story.remote ? "demo-agent" : null,
      typicalLatencyMs: story.latency,
      measurements: [],
      outages: [],
    };
    const isDown = (ago: number) => story.outages?.some((outage) => ago <= outage.startedAgo && ago > (outage.endedAgo ?? -1)) ?? false;
    monitor.measurements = sampleTimes(now)
      .filter((at) => now - at >= (story.pausedAgo ?? 0))
      .map((at) => createMeasurement({ ...monitor, typicalLatencyMs: story.latencyAt?.(now - at) ?? story.latency }, at, !isDown(now - at)));
    monitor.outages = (story.outages ?? []).map((outage) => {
      const startedAt = now - outage.startedAgo;
      const endedAt = outage.endedAgo === null ? null : now - outage.endedAgo;
      return {
        id: createId("outage"),
        startedAt: new Date(startedAt).toISOString(),
        endedAt: endedAt === null ? null : new Date(endedAt).toISOString(),
        failureCount: monitor.measurements.filter((item) => !item.success && Date.parse(item.completedAt) >= startedAt && Date.parse(item.completedAt) <= (endedAt ?? now)).length,
        reason: "TIMEOUT",
      };
    });
    return monitor;
  });
}
