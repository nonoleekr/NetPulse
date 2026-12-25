import type { DiagnosticKind, DiagnosticRun, NetworkAnalysis } from "@netpulse/contracts";
// The demo runs the API's own rules, so its findings are worked out, not written by hand.
import { analyzeNetwork } from "../../../api/src/analysis";
import type { History, Monitor } from "../types";
import { createDiagnostic } from "./diagnostics";
import { createId, createMeasurement, createSampleMonitors, type DemoMonitor } from "./sample-data";

/** Stands in for the API: same paths and replies, but everything lives in this browser tab. */
let monitors = createSampleMonitors(Date.now());
const diagnostics: DiagnosticRun[] = [];

const updateIntervalMs = 5000;
const analysisSampleLimit = 250; // The same limit as the API.
const percent = (part: number, whole: number) => whole ? Math.round((part / whole) * 10_000) / 100 : null;

function activeOutage(monitor: DemoMonitor) {
  return monitor.outages.find((outage) => outage.endedAt === null) ?? null;
}

function toMonitor(monitor: DemoMonitor): Monitor {
  const { typicalLatencyMs: _latency, outages: _outages, measurements, ...details } = monitor;
  const failedProbes = measurements.filter((item) => !item.success).length;
  const outage = activeOutage(monitor);
  return {
    ...details,
    measurements: measurements.slice(-1),
    completedProbes: measurements.length,
    failedProbes,
    packetLossPercent: percent(failedProbes, measurements.length),
    sampledAvailabilityPercent: percent(measurements.length - failedProbes, measurements.length),
    status: !monitor.enabled ? "PAUSED" : outage ? "DOWN" : measurements.length ? "UP" : "UNKNOWN",
    activeOutage: outage,
  };
}

function toHistory(monitor: DemoMonitor, hours: number): History {
  const now = Date.now();
  const from = now - hours * 3_600_000;
  const measurements = monitor.measurements.filter((item) => Date.parse(item.completedAt) >= from);
  const outages = monitor.outages.filter((item) => item.endedAt === null || Date.parse(item.endedAt) >= from);
  const latencies = measurements.flatMap((item) => item.latencyMs === null ? [] : [item.latencyMs]);
  const failedProbes = measurements.filter((item) => !item.success).length;
  const downtime = outages.reduce((total, item) => total + (item.endedAt ? Date.parse(item.endedAt) : now) - Math.max(from, Date.parse(item.startedAt)), 0);
  return {
    measurements,
    outages,
    durationAvailabilityPercent: percent(now - from - downtime, now - from) ?? 100,
    sampledAvailabilityPercent: percent(measurements.length - failedProbes, measurements.length),
    packetLossPercent: percent(failedProbes, measurements.length),
    averageLatencyMs: latencies.length ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null,
    minimumLatencyMs: latencies.length ? Math.min(...latencies) : null,
    maximumLatencyMs: latencies.length ? Math.max(...latencies) : null,
    successfulProbes: measurements.length - failedProbes,
    failedProbes,
    outageCount: outages.length,
  };
}

function toAnalysis(hours: number): NetworkAnalysis {
  const to = new Date();
  const from = new Date(to.getTime() - hours * 3_600_000);
  return analyzeNetwork(monitors.map((monitor) => {
    const inWindow = monitor.measurements.filter((item) => Date.parse(item.completedAt) >= from.getTime());
    return {
      id: monitor.id, name: monitor.name, kind: monitor.kind,
      measurements: inWindow.slice(-analysisSampleLimit).map((item) => ({
        id: item.id ?? "", completedAt: new Date(item.completedAt), success: item.success, latencyMs: item.latencyMs,
        statusCode: item.statusCode, errorCode: item.errorCode, source: item.source ?? "LOCAL",
      })),
      outages: monitor.outages.map((item) => ({ ...item, startedAt: new Date(item.startedAt), endedAt: item.endedAt ? new Date(item.endedAt) : null })),
      diagnostics: diagnostics.filter((item) => item.monitorId === monitor.id).map((item) => ({
        id: item.id, kind: item.kind, status: item.status, startedAt: new Date(item.startedAt), resultJson: JSON.stringify(item.result), errorCode: item.errorCode,
      })),
      evidenceWindowTruncated: inWindow.length > analysisSampleLimit,
    };
  }), from, to, hours);
}

function probe(monitor: DemoMonitor) {
  const outage = activeOutage(monitor);
  monitor.measurements.push(createMeasurement(monitor, Date.now(), !outage));
  if (outage) outage.failureCount += 1;
}

function addMonitor(input: { name: string; kind: Monitor["kind"]; url?: string; host?: string; port?: number }) {
  if (input.kind === "HTTP" && !URL.canParse(input.url ?? "")) throw new Error("Enter a full address, such as https://example.com.");
  const monitor: DemoMonitor = {
    id: createId("monitor"), name: input.name, kind: input.kind, url: input.url ?? "", host: input.host ?? null, port: input.port ?? null,
    enabled: true, agentId: null, typicalLatencyMs: 80, measurements: [], outages: [],
  };
  probe(monitor);
  monitors.push(monitor);
  return toMonitor(monitor);
}

export async function demoRequest(path: string, init?: RequestInit): Promise<unknown> {
  const url = new URL(path, "http://demo.invalid");
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  const hours = Number(url.searchParams.get("hours") ?? 24);
  const [resource, id, action] = url.pathname.split("/").filter(Boolean);

  if (resource === "analysis") return toAnalysis(hours);
  if (resource === "monitors" && !id) return method === "POST" ? addMonitor(body) : monitors.map(toMonitor);

  const monitor = monitors.find((item) => item.id === id);
  if (resource !== "monitors" || !monitor) throw new Error("This is not part of the demo.");
  if (action === "history") return toHistory(monitor, hours);
  if (action === "diagnostics") {
    const run = createDiagnostic(body.kind as DiagnosticKind, monitor, Date.now());
    diagnostics.push(run);
    return run;
  }
  if (method === "DELETE") {
    monitors = monitors.filter((item) => item !== monitor);
    return {};
  }
  if (method === "PATCH") {
    monitor.enabled = body.enabled;
    if (monitor.enabled) probe(monitor);
  }
  return toMonitor(monitor);
}

/** Adds a new sample reading to each running monitor every few seconds. Returns a function that stops it. */
export function startDemoUpdates(onMonitorChanged: (monitorId: string) => void) {
  const timer = setInterval(() => {
    for (const monitor of monitors.filter((item) => item.enabled)) {
      probe(monitor);
      onMonitorChanged(monitor.id);
    }
  }, updateIntervalMs);
  return () => clearInterval(timer);
}
