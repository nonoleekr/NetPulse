import { useEffect, useRef, useState } from "react";
import { errorMessage, isDemo, request } from "./api";
import { AddMonitor } from "./components/AddMonitor";
import { Agents } from "./components/Agents";
import { Analysis } from "./components/Analysis";
import { Diagnostics } from "./components/Diagnostics";
import { MonitorCard } from "./components/MonitorCard";
import { historyWindows, type History, type Monitor } from "./types";
import { useLiveUpdates } from "./useLiveUpdates";

export function App() {
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const [createdId, setCreatedId] = useState("");
  const [historyHours, setHistoryHours] = useState("24");
  const [history, setHistory] = useState<Record<string, History>>({});
  const [historyError, setHistoryError] = useState("");

  // A refresh already in progress can finish after a delete and bring the monitor back.
  const deletedIds = useRef(new Set<string>());

  const load = async () => {
    const data = (await request<Monitor[]>("/monitors")).filter((monitor) => !deletedIds.current.has(monitor.id));
    setMonitors(data);
    return data;
  };
  const loadMonitor = async (monitorId: string) => {
    try {
      const data = await request<Monitor>(`/monitors/${monitorId}`);
      if (deletedIds.current.has(monitorId)) return;
      setMonitors((current) => current.some((monitor) => monitor.id === monitorId)
        ? current.map((monitor) => monitor.id === monitorId ? data : monitor)
        : [...current, data]);
    } catch (loadError) {
      if (!deletedIds.current.has(monitorId)) setError(errorMessage(loadError, "Could not refresh monitor."));
    }
  };
  const loadHistory = async (monitorId: string) => {
    try {
      const data = await request<History>(`/monitors/${monitorId}/history?hours=${historyHours}`);
      setHistory((current) => ({ ...current, [monitorId]: data }));
    } catch (loadError) {
      setHistoryError(errorMessage(loadError, "Could not load history."));
    }
  };

  useEffect(() => {
    let disposed = false;
    setLoading(true);
    setError("");
    void load()
      .then((data) => Promise.all(data.map((monitor) => loadHistory(monitor.id))))
      .catch((loadError) => {
        if (!disposed) setError(errorMessage(loadError, "Could not load monitors."));
      })
      .finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [historyHours]);

  const connectionStatus = useLiveUpdates({
    onOpen: load,
    onMonitorChanged: (monitorId) => {
      void loadMonitor(monitorId);
      void loadHistory(monitorId);
    },
  });

  // The form sits below the cards, so take the visitor to the one they just added.
  useEffect(() => {
    const card = createdId ? document.getElementById(`monitor-${createdId}`) : null;
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "center" });
  }, [createdId]);

  async function updateMonitor(monitor: Monitor, enabled: boolean) {
    setError("");
    setActionId(monitor.id);
    setActionError(null);
    try {
      await request(`/monitors/${monitor.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      await loadMonitor(monitor.id);
    } catch (failure) {
      setActionError({ id: monitor.id, message: errorMessage(failure, "Could not update monitor.") });
    } finally {
      setActionId(null);
    }
  }

  async function deleteMonitor(monitor: Monitor) {
    if (!window.confirm(`Delete "${monitor.name}" and its history? This cannot be undone.`)) return;
    setActionId(monitor.id);
    setActionError(null);
    try {
      await request(`/monitors/${monitor.id}`, { method: "DELETE" });
      deletedIds.current.add(monitor.id);
      setMonitors((current) => current.filter((item) => item.id !== monitor.id));
      setHistory((current) => {
        const next = { ...current };
        delete next[monitor.id];
        return next;
      });
    } catch (failure) {
      setActionError({ id: monitor.id, message: errorMessage(failure, "Could not delete monitor.") });
    } finally {
      setActionId(null);
    }
  }

  return <main>
    {isDemo && <p className="demo-note" role="note"><strong>Demo.</strong> Every name and number here is made up. No real checks run, and your changes disappear when you reload.</p>}
    <header>
      <p className="eyebrow">NETPULSE / OPERATIONS</p>
      <h1>Know when the network changes.</h1>
      <p className="subtitle">HTTP, TCP, and ICMP monitoring with outage history.</p>
      <a className="guide-link" href="https://github.com/nonoleekr/NetPulse/blob/main/docs/learn/how-netpulse-works.md" target="_blank" rel="noreferrer">New to this? Read the plain-language guide</a>
      <span className={`connection ${connectionStatus}`} role="status" aria-live="polite">
        <span className="status-dot" aria-hidden="true" />{connectionStatus === "live" ? (isDemo ? "Simulated updates" : "Live updates") : connectionStatus === "reconnecting" ? "Reconnecting" : "Offline"}
      </span>
    </header>
    <div className="content-heading"><div><p className="section-kicker">Fleet view</p><h2>Monitors</h2></div><div className="history-window"><span className="muted">{monitors.length} configured</span><label>History window<select value={historyHours} onChange={(event) => setHistoryHours(event.target.value)}>{Object.entries(historyWindows).map(([hours, label]) => <option key={hours} value={hours}>{label}</option>)}</select></label></div></div>
    {error && <p className="error" role="alert">{error}</p>}
    <section className="grid" aria-live="polite">
      {loading && <div className="empty"><strong>Loading monitors…</strong><span>Connecting to the local API.</span></div>}
      {!loading && !monitors.length && <div className="empty"><strong>No monitors yet</strong><span>Add a real HTTP, TCP, or ICMP target below to begin collecting measurements.</span></div>}
      {!loading && monitors.map((monitor) => <MonitorCard
        key={monitor.id}
        monitor={monitor}
        history={history[monitor.id]}
        historyHours={historyHours}
        historyError={historyError}
        busy={actionId === monitor.id}
        actionError={actionError?.id === monitor.id ? actionError.message : ""}
        onToggle={() => void updateMonitor(monitor, !monitor.enabled)}
        onDelete={() => void deleteMonitor(monitor)}
      />)}
    </section>
    <AddMonitor onCreated={async (monitorId) => { setError(""); await Promise.all([load(), loadHistory(monitorId)]); setCreatedId(monitorId); }} />
    <Diagnostics monitors={monitors} />
    <Analysis />
    {!isDemo && <Agents monitors={monitors} onMonitorsChanged={load} />}
  </main>;
}
