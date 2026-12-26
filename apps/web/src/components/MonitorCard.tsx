import type { History, Monitor } from "../types";

function formatStatus(status: Monitor["status"]) {
  return status === "UP" ? "Up" : status === "DOWN" ? "Down" : status === "PAUSED" ? "Paused" : "Unknown";
}

type Props = {
  monitor: Monitor;
  history: History | undefined;
  historyHours: string;
  historyError: string;
  busy: boolean;
  actionError: string;
  onHistoryHoursChange: (hours: string) => void;
  onToggle: () => void;
  onDelete: () => void;
};

export function MonitorCard({ monitor, history: monitorHistory, historyHours, historyError, busy, actionError, onHistoryHoursChange, onToggle, onDelete }: Props) {
  const latest = monitor.measurements[0];
  const points = monitorHistory?.measurements.slice(-30) ?? [];
  const maximum = Math.max(...points.flatMap((item) => item.latencyMs === null ? [] : [item.latencyMs]), 1);
  return <article className="card" id={`monitor-${monitor.id}`} tabIndex={-1}>
    <div className="card-top"><div><h3>{monitor.name}</h3><p>{monitor.kind} · {monitor.kind === "TCP" ? `${monitor.host}:${monitor.port}` : monitor.kind === "ICMP" ? monitor.host : monitor.url}</p></div><span className={`pill ${monitor.status.toLowerCase()}`} aria-label={`Monitor status: ${formatStatus(monitor.status)}`}>{formatStatus(monitor.status)}</span></div>
    <div className="metric"><strong>{latest?.latencyMs ?? "—"}{latest?.latencyMs ? " ms" : ""}</strong><span>{latest ? `${latest.success ? "latest response" : "latest probe failed"} · ${latest.source === "AGENT" ? "remote agent" : "local coordinator"}` : "awaiting first probe"}</span></div>
    <div className="stats"><span><strong>{monitorHistory?.sampledAvailabilityPercent ?? monitor.sampledAvailabilityPercent ?? "—"}%</strong>sampled availability</span><span><strong>{monitorHistory?.packetLossPercent ?? monitor.packetLossPercent ?? "—"}%</strong>packet loss</span><span><strong>{monitorHistory?.outageCount ?? 0}</strong>outages</span></div>
    <div className="history-heading"><span>History · {historyHours === "24" ? "24 hours" : historyHours === "720" ? "30 days" : `${historyHours} hours`}</span><label>Window <select value={historyHours} onChange={(e) => onHistoryHoursChange(e.target.value)}><option value="1">1 hour</option><option value="6">6 hours</option><option value="24">24 hours</option><option value="168">7 days</option><option value="720">30 days</option></select></label></div>
    {historyError && <p className="error compact" role="alert">{historyError}</p>}
    <div className="history-chart" aria-label="Recent latency and probe result history">{points.map((point, index) => {
      const height = point.latencyMs === null ? 8 : Math.max(8, Math.round((point.latencyMs / maximum) * 34));
      return <span key={point.id ?? `${point.completedAt}-${index}`} className={`history-point ${point.success ? "success" : "failure"}`} style={{ height }} title={`${new Date(point.completedAt).toLocaleString()} — ${point.success ? `${point.latencyMs ?? "No latency"} ms` : "failed probe"}`} />;
    })}{!points.length && <span className="chart-empty">No measurements in this window</span>}</div>
    <div className="card-footer"><span className="muted">{latest ? `Checked ${new Date(latest.completedAt).toLocaleString()}` : "First real probe is running…"}</span><div className="actions"><button className="secondary" disabled={busy} onClick={() => onToggle()}>{monitor.enabled ? "Pause" : "Resume"}</button><button className="secondary danger" disabled={busy} onClick={() => onDelete()}>Delete</button></div></div>
    {actionError && <p className="error compact" role="alert">{actionError}</p>}
    {monitor.activeOutage && <p className="outage-note" role="status">Down since {new Date(monitor.activeOutage.startedAt).toLocaleString()} · {monitor.activeOutage.failureCount} consecutive failures</p>}
    {monitorHistory?.outages.length ? <div className="outage-history" aria-label="Outage history"><strong>Outage history</strong>{monitorHistory.outages.slice(-3).map((outage) => <p key={outage.id}>{new Date(outage.startedAt).toLocaleString()} → {outage.endedAt ? new Date(outage.endedAt).toLocaleString() : "ongoing"}</p>)}</div> : null}
  </article>;
}
