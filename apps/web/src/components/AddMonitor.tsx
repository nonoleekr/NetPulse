import { useState, type FormEvent } from "react";
import { errorMessage, isDemo, request } from "../api";
import type { Monitor } from "../types";

type Props = { onCreated: (monitorId: string) => Promise<unknown> };

export function AddMonitor({ onCreated }: Props) {
  const [name, setName] = useState("Local test");
  const [url, setUrl] = useState("https://example.com");
  const [kind, setKind] = useState<Monitor["kind"]>("HTTP");
  const [host, setHost] = useState("example.com");
  const [port, setPort] = useState("443");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function addMonitor(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const monitor = await request<Monitor>("/monitors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(kind === "HTTP"
          ? { name, kind, url, intervalSeconds: 30, timeoutMs: 5000 }
          : { name, kind, host, ...(kind === "TCP" ? { port: Number(port) } : {}), intervalSeconds: 30, timeoutMs: 5000 }),
      });
      await onCreated(monitor.id);
    } catch (submitError) {
      setError(errorMessage(submitError, "Could not create monitor."));
    } finally {
      setSubmitting(false);
    }
  }

  return <section className="panel" aria-labelledby="add-heading">
    <div className="section-heading"><div><p className="section-kicker">New check</p><h2 id="add-heading">Add a monitor</h2></div><span className="panel-note">{isDemo ? "Updates every 5 seconds in this demo" : "Runs every 30 seconds"}</span></div>
    <form onSubmit={addMonitor}>
      <label>Monitor name<input aria-label="Monitor name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Monitor name" /></label>
      <label>Probe type<select aria-label="Probe type" value={kind} onChange={(e) => { setKind(e.target.value as Monitor["kind"]); setError(""); }}><option value="HTTP">HTTP(S)</option><option value="TCP">TCP</option><option value="ICMP">ICMP</option></select></label>
      <label className="grow">{kind === "HTTP" ? "HTTP URL" : "Host"}{kind === "HTTP" ? <input aria-label="HTTP URL" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" /> : <input aria-label="Host" required value={host} onChange={(e) => setHost(e.target.value)} placeholder="example.com or IP address" />}</label>
      {kind === "TCP" && <label>TCP port<input aria-label="TCP port" required type="number" min="1" max="65535" value={port} onChange={(e) => setPort(e.target.value)} /></label>}
      <button type="submit" disabled={submitting}>{submitting ? "Starting…" : "Start monitoring"}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
