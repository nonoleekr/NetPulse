import { useState } from "react";
import type { DiagnosticKind, DiagnosticRun } from "@netpulse/contracts";
import { errorMessage, request } from "../api";
import type { Monitor } from "../types";

function DiagnosticResult({ diagnostic }: { diagnostic: DiagnosticRun }) {
  const { result } = diagnostic;
  return <div className="diagnostic-result" role="status">
    <strong>{diagnostic.kind} · {diagnostic.status}</strong>
    <span>{new Date(diagnostic.startedAt).toLocaleString()} · {diagnostic.durationMs ?? "—"} ms</span>
    {result?.kind === "DNS" && <>
      <span>A: {result.records.A.join(", ") || "No records"} ({result.recordStatus.A.toLowerCase()})</span>
      <span>AAAA: {result.records.AAAA.join(", ") || "No records"} ({result.recordStatus.AAAA.toLowerCase()})</span>
    </>}
    {result?.kind === "ROUTE" && <>
      <span>{result.reachedDestination ? "Reached the target" : "Did not reach the target"} · {result.hops.length} {result.hops.length === 1 ? "stop" : "stops"} on the way</span>
      <ol>{result.hops.map((hop) => <li key={hop.hop} value={hop.hop}>{hop.responsive ? `${hop.address ?? "Unknown address"} · ${hop.latencyMs === null ? "no time reported" : `${hop.latencyMs} ms`}` : "No reply"}</li>)}</ol>
    </>}
    {result?.kind === "HTTP" && <>
      <span>HTTP/{result.httpVersion} {result.statusCode} · {result.redirectCount} redirects</span>
      <span>DNS {result.timings.dnsLookupMs} ms · connect {result.timings.tcpConnectMs} ms · TLS {result.timings.tlsHandshakeMs ?? "—"} ms · first byte {result.timings.timeToFirstByteMs} ms</span>
      <span>{result.finalUrl} · {result.responseBytes} bytes{result.responseTruncated ? " (bounded)" : ""}</span>
    </>}
    {result?.kind === "TLS" && <>
      <span>{result.protocol ?? "Unknown protocol"} · {result.cipher ?? "Unknown cipher"} · {result.authorized ? "trusted" : `not trusted${result.authorizationError ? ` (${result.authorizationError})` : ""}`}</span>
      <span>{result.hostnameMatched ? "hostname matches" : `hostname mismatch${result.hostnameError ? ` (${result.hostnameError})` : ""}`} · certificate {result.certificate.validityStatus.toLowerCase()}</span>
      <span>{result.certificate.subjectCommonName ?? result.hostname} · expires {new Date(result.certificate.validTo).toLocaleDateString()} ({result.certificate.daysRemaining} days)</span>
      <span>DNS {result.timings.dnsLookupMs} ms · connect {result.timings.tcpConnectMs} ms · handshake {result.timings.tlsHandshakeMs} ms</span>
    </>}
    {diagnostic.errorMessage && <span className="error">{diagnostic.errorMessage}</span>}
  </div>;
}

export function Diagnostics({ monitors }: { monitors: Monitor[] }) {
  const [diagnosticMonitorId, setDiagnosticMonitorId] = useState("");
  const [diagnostic, setDiagnostic] = useState<DiagnosticRun | null>(null);
  const [diagnosticLoading, setDiagnosticLoading] = useState(false);
  const [diagnosticError, setDiagnosticError] = useState("");
  const diagnosticMonitor = monitors.find((monitor) => monitor.id === diagnosticMonitorId);

  async function runDiagnostic(kind: DiagnosticKind) {
    if (!diagnosticMonitorId) return;
    setDiagnosticLoading(true);
    setDiagnosticError("");
    try {
      setDiagnostic(await request<DiagnosticRun>(`/monitors/${diagnosticMonitorId}/diagnostics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind }),
      }));
    } catch (error) {
      setDiagnosticError(errorMessage(error, "Diagnostic failed."));
    } finally {
      setDiagnosticLoading(false);
    }
  }

  return <section className="panel diagnostics" aria-labelledby="diagnostics-heading">
    <div className="section-heading"><div><p className="section-kicker">Check it now</p><h2 id="diagnostics-heading">Diagnostics</h2></div><span className="panel-note">Runs only when you press a button</span></div>
    <div className="diagnostic-controls">
      <label>Monitor<select aria-label="Diagnostic monitor" value={diagnosticMonitorId} disabled={diagnosticLoading} onChange={(event) => { setDiagnosticMonitorId(event.target.value); setDiagnostic(null); setDiagnosticError(""); }}><option value="">Select a monitor</option>{monitors.map((monitor) => <option key={monitor.id} value={monitor.id}>{monitor.name}</option>)}</select></label>
      <button type="button" className="secondary" disabled={!diagnosticMonitorId || diagnosticLoading} onClick={() => void runDiagnostic("DNS")}>{diagnosticLoading ? "Running…" : "Resolve DNS"}</button>
      <button type="button" className="secondary" disabled={!diagnosticMonitorId || diagnosticLoading} onClick={() => void runDiagnostic("ROUTE")}>Trace route</button>
      <button type="button" className="secondary" disabled={diagnosticMonitor?.kind !== "HTTP" || diagnosticLoading} onClick={() => void runDiagnostic("HTTP")}>Inspect HTTP</button>
      <button type="button" className="secondary" disabled={diagnosticMonitor?.kind !== "HTTP" || !diagnosticMonitor.url.startsWith("https://") || diagnosticLoading} onClick={() => void runDiagnostic("TLS")}>Inspect TLS</button>
    </div>
    {diagnosticError && <p className="error" role="alert">{diagnosticError}</p>}
    {diagnostic && <DiagnosticResult diagnostic={diagnostic} />}
  </section>;
}
