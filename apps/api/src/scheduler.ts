import { prisma } from "./db.js";
import { probeHttp } from "./probe.js";
import { emitMeasurementCompleted } from "./measurement-events.js";
import type { WebSocketEvent } from "@netpulse/contracts";
import type { ProbeResult } from "./probe.js";
import { probeTcp } from "./tcp-probe.js";
import { probeIcmp } from "./icmp-probe.js";
import type { ProbeTarget } from "./probe-types.js";
import { updateOutageState } from "./outages.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { dispatchAgentProbe } from "./agents.js";

const timers = new Map<string, NodeJS.Timeout>();
const schedules = new Map<string, symbol>();
const active = new Set<string>();
let retentionTimer: NodeJS.Timeout | undefined;

async function runProbeSafely(monitorId: string) {
  try {
    await runProbe(monitorId);
  } catch (error) {
    logger.error("probe.failed_unhandled", { monitorId, error: error instanceof Error ? error.message : "Unknown error" });
  }
}

async function executeProbe(target: ProbeTarget, timeoutMs: number) {
  if (target.kind === "TCP") return probeTcp(target.host ?? target.url, target.port ?? 0, timeoutMs);
  if (target.kind === "ICMP") return probeIcmp(target.host ?? target.url, timeoutMs);
  return probeHttp(target.url, timeoutMs);
}

export async function runProbe(
  monitorId: string,
  probe: (target: ProbeTarget, timeoutMs: number) => Promise<ProbeResult> = executeProbe,
) {
  if (active.has(monitorId)) return null;
  // Reserve the slot before the first await so overlapping calls cannot both probe.
  active.add(monitorId);
  try {
    const monitor = await prisma.monitor.findUnique({ where: { id: monitorId } });
    if (!monitor || !monitor.enabled) return null;
    if (monitor.agentId) return await dispatchAgentProbe(monitor);

    const startedAt = new Date();
    const result = await probe({
      kind: (monitor.kind || "HTTP") as ProbeTarget["kind"],
      url: monitor.url,
      host: monitor.host ?? undefined,
      port: monitor.port ?? undefined,
    }, monitor.timeoutMs);
    const currentMonitor = await prisma.monitor.findUnique({ where: { id: monitorId } });
    if (!currentMonitor) return null;
    const measurement = await prisma.measurement.create({
      data: {
        monitorId,
        startedAt,
        completedAt: new Date(),
        success: result.success,
        latencyMs: result.latencyMs,
        statusCode: result.statusCode,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
      },
    });
    await updateOutageState(monitorId, measurement.completedAt, measurement.success, measurement.errorMessage);
    const event: WebSocketEvent = {
      type: "measurement.completed",
      occurredAt: measurement.completedAt.toISOString(),
      payload: {
        monitorId: measurement.monitorId,
        measurementId: measurement.id,
        completedAt: measurement.completedAt.toISOString(),
        success: measurement.success,
      },
    };
    emitMeasurementCompleted(event);
    return measurement;
  } finally {
    active.delete(monitorId);
  }
}

export async function scheduleMonitor(monitorId: string) {
  clearSchedule(monitorId);
  // Only the latest request may start an interval. Clearing or replacing the
  // schedule during the awaits below makes this request stale.
  const schedule = Symbol(monitorId);
  schedules.set(monitorId, schedule);
  try {
    await runProbe(monitorId);
    const monitor = await prisma.monitor.findUnique({ where: { id: monitorId } });
    if (!monitor?.enabled || schedules.get(monitorId) !== schedule) return;
    const timer = setInterval(() => void runProbeSafely(monitorId), monitor.intervalSeconds * 1000);
    timers.set(monitorId, timer);
  } finally {
    if (schedules.get(monitorId) === schedule) schedules.delete(monitorId);
  }
}

export function clearSchedule(monitorId: string) {
  schedules.delete(monitorId);
  const timer = timers.get(monitorId);
  if (timer) clearInterval(timer);
  timers.delete(monitorId);
}

export async function startScheduler() {
  const monitors = await prisma.monitor.findMany({ where: { enabled: true } });
  for (const monitor of monitors) void scheduleMonitor(monitor.id).catch((error) => logger.error("monitor.schedule_failed", { monitorId: monitor.id, error: error instanceof Error ? error.message : "Unknown error" }));
  await pruneHistory();
  retentionTimer = setInterval(() => void pruneHistory().catch((error) => logger.error("retention.cleanup_failed", { error: error instanceof Error ? error.message : "Unknown error" })), 60 * 60 * 1000);
}

export function stopScheduler() {
  schedules.clear();
  for (const monitorId of timers.keys()) clearSchedule(monitorId);
  if (retentionTimer) clearInterval(retentionTimer);
  retentionTimer = undefined;
}

export async function pruneHistory(now = new Date()) {
  const cutoff = new Date(now.getTime() - config.retentionDays * 24 * 60 * 60 * 1000);
  await prisma.measurement.deleteMany({ where: { completedAt: { lt: cutoff } } });
  await prisma.diagnosticRun.deleteMany({ where: { startedAt: { lt: cutoff } } });
  await prisma.agentTask.deleteMany({ where: { issuedAt: { lt: cutoff } } });
  await prisma.outage.deleteMany({ where: { endedAt: { not: null, lt: cutoff } } });
}
