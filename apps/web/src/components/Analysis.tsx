import { useEffect, useRef, useState } from "react";
import type { NetworkAnalysis } from "@netpulse/contracts";
import { errorMessage, request } from "../api";

export function Analysis() {
  const [analysis, setAnalysis] = useState<NetworkAnalysis | null>(null);
  const [analysisHours, setAnalysisHours] = useState("24");
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState("");

  const latestRequest = useRef(0);

  const loadAnalysis = async () => {
    // A slower, older request must not replace the window chosen since.
    const current = ++latestRequest.current;
    setAnalysisLoading(true);
    setAnalysisError("");
    try {
      const result = await request<NetworkAnalysis>(`/analysis?hours=${analysisHours}`);
      if (current === latestRequest.current) setAnalysis(result);
    } catch (error) {
      if (current === latestRequest.current) setAnalysisError(errorMessage(error, "Could not load analysis."));
    } finally {
      if (current === latestRequest.current) setAnalysisLoading(false);
    }
  };

  useEffect(() => { void loadAnalysis(); }, [analysisHours]);

  return <section className="panel analysis" aria-labelledby="analysis-heading">
    <div className="section-heading"><div><p className="section-kicker">Evidence review</p><h2 id="analysis-heading">Network analysis</h2></div><span className="panel-note">Deterministic analysis · AI assistance disabled</span></div>
    <div className="analysis-controls">
      <label>Analysis window<select aria-label="Analysis window" value={analysisHours} onChange={(event) => setAnalysisHours(event.target.value)}><option value="24">24 hours</option><option value="168">7 days</option><option value="720">30 days</option></select></label>
      <button type="button" className="secondary" disabled={analysisLoading} onClick={() => void loadAnalysis()}>{analysisLoading ? "Analyzing…" : "Refresh analysis"}</button>
    </div>
    {analysisError && <p className="error" role="alert">{analysisError}</p>}
    {analysis && <>
      <div className="analysis-summary" role="status" aria-live="polite">
        <span className={`pill analysis-${analysis.health.toLowerCase()}`}>{analysis.health.toLowerCase().replaceAll("_", " ")}</span>
        <div><strong>{analysis.summary}</strong><span>{analysis.analyzedMonitorCount} monitor(s) · {new Date(analysis.window.from).toLocaleString()} to {new Date(analysis.window.to).toLocaleString()}</span></div>
      </div>
      <p className="analysis-boundary">{analysis.assistance.message}</p>
      {(analysis.limits.monitorsTruncated || analysis.monitors.some((monitor) => monitor.evidenceWindowTruncated)) && <p className="analysis-limit" role="status">Analysis reached a configured query limit. Findings use the newest bounded evidence and may not represent older records in the selected window.</p>}
      {!analysis.findings.length && <p className="muted">No findings matched the selected evidence window.</p>}
      <div className="finding-list">
        {analysis.findings.map((finding) => {
          const analyzedMonitor = analysis.monitors.find((item) => item.monitorId === finding.monitorId);
          return <article className={`finding finding-${finding.severity.toLowerCase()}`} key={finding.id}>
            <div className="finding-heading"><div><span className="finding-meta">{finding.severity} · {finding.confidence} evidence · {finding.classification.replaceAll("_", " ")}</span><h3>{finding.title}</h3></div><span className="muted">{analyzedMonitor?.monitorName ?? finding.monitorId}</span></div>
            <p><strong>Observation:</strong> {finding.observation}</p>
            {finding.possibleExplanations.length > 0 && <p><strong>Possible explanation:</strong> {finding.possibleExplanations.join(" ")}</p>}
            <p><strong>Recommended next step:</strong> {finding.recommendation}</p>
            {finding.evidence.length > 0 && <details><summary>Supporting evidence ({finding.evidence.length})</summary><ul>{finding.evidence.map((item) => <li key={`${item.kind}-${item.id}`}><code>{item.id}</code> · {new Date(item.occurredAt).toLocaleString()} · {item.summary}</li>)}</ul></details>}
          </article>;
        })}
      </div>
      <div className="analysis-monitors">
        {analysis.monitors.map((monitor) => <article key={monitor.monitorId} className="analysis-monitor"><div><strong>{monitor.monitorName}</strong><span>{monitor.monitorKind} · {monitor.measurementCount} samples · {monitor.sourceCounts.local} local / {monitor.sourceCounts.agent} agent{monitor.evidenceWindowTruncated ? " · evidence limit reached" : ""}</span></div><span>{monitor.baseline ? `${monitor.baseline.recentAverageLatencyMs} ms recent vs ${monitor.baseline.baselineAverageLatencyMs} ms baseline (${monitor.baseline.changePercent}%)` : "Baseline unavailable"}</span></article>)}
      </div>
    </>}
  </section>;
}
