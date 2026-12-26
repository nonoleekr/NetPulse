import type { AnalysisEvidence, AnalysisFinding, AnalysisHealth, AnalysisSeverity, DiagnosticResult, MonitorAnalysis, NetworkAnalysis } from "@netpulse/contracts";

export type AnalysisMeasurementInput = {
  id: string;
  completedAt: Date;
  success: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  errorCode: string | null;
  source: string;
};

export type AnalysisOutageInput = { id: string; startedAt: Date; endedAt: Date | null; failureCount: number; reason: string | null };
export type AnalysisDiagnosticInput = { id: string; kind: string; status: string; startedAt: Date; resultJson: string | null; errorCode: string | null };
export type AnalysisMonitorInput = {
  id: string;
  name: string;
  kind: string;
  measurements: AnalysisMeasurementInput[];
  outages: AnalysisOutageInput[];
  diagnostics: AnalysisDiagnosticInput[];
  evidenceWindowTruncated?: boolean;
};

export const analysisLimits = {
  minimumAvailabilitySamples: 5,
  minimumBaselineSamples: 20,
  maximumEvidencePerFinding: 5,
  maximumFindings: 100,
} as const;

const severityOrder: Record<AnalysisSeverity, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };
const round = (value: number) => Math.round(value * 100) / 100;
const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function safeDiagnosticResult(value: string | null): DiagnosticResult | null {
  if (!value || value.length > 256 * 1024) return null;
  try {
    const parsed = JSON.parse(value) as { kind?: unknown };
    return parsed && typeof parsed === "object" && typeof parsed.kind === "string" ? parsed as DiagnosticResult : null;
  } catch { return null; }
}

/** A run that is still going, was cancelled or has an unreadable result is not evidence. */
function isUsableDiagnostic(item: AnalysisDiagnosticInput) {
  if (item.kind === "DNS" && item.status === "FAILED") return true;
  if (item.status !== "COMPLETED") return false;
  const result = safeDiagnosticResult(item.resultJson);
  return item.kind === "DNS" ? isDnsResult(result) : item.kind === "HTTP" ? isHttpResult(result) : isTlsResult(result);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDnsResult(result: DiagnosticResult | null): result is Extract<DiagnosticResult, { kind: "DNS" }> {
  return result?.kind === "DNS" && isRecord(result.recordStatus)
    && ["RESOLVED", "ABSENT", "FAILED"].includes(String(result.recordStatus.A))
    && ["RESOLVED", "ABSENT", "FAILED"].includes(String(result.recordStatus.AAAA));
}

function isHttpResult(result: DiagnosticResult | null): result is Extract<DiagnosticResult, { kind: "HTTP" }> {
  return result?.kind === "HTTP" && Number.isInteger(result.statusCode) && isRecord(result.timings)
    && typeof result.timings.timeToFirstByteMs === "number" && Number.isFinite(result.timings.timeToFirstByteMs);
}

function isTlsResult(result: DiagnosticResult | null): result is Extract<DiagnosticResult, { kind: "TLS" }> {
  return result?.kind === "TLS" && typeof result.authorized === "boolean" && typeof result.hostnameMatched === "boolean"
    && isRecord(result.certificate) && typeof result.certificate.daysRemaining === "number" && Number.isFinite(result.certificate.daysRemaining)
    && ["VALID", "EXPIRED", "NOT_YET_VALID"].includes(String(result.certificate.validityStatus));
}

function measurementEvidence(measurements: AnalysisMeasurementInput[]): AnalysisEvidence[] {
  return measurements.slice(-analysisLimits.maximumEvidencePerFinding).map((measurement) => ({
    kind: "MEASUREMENT",
    id: measurement.id,
    occurredAt: measurement.completedAt.toISOString(),
    summary: `${measurement.source === "AGENT" ? "Agent" : "Local"} ${measurement.success ? "successful" : "failed"} measurement${measurement.latencyMs === null ? "" : ` at ${measurement.latencyMs} ms`}${measurement.statusCode === null ? "" : ` with HTTP ${measurement.statusCode}`}${measurement.errorCode ? ` (${measurement.errorCode})` : ""}`,
  }));
}

function quality(sampleCount: number) {
  return sampleCount >= 30 ? "HIGH" as const : sampleCount >= 10 ? "MEDIUM" as const : "LOW" as const;
}

function finding(base: Omit<AnalysisFinding, "id">, discriminator: string): AnalysisFinding {
  return { id: `${base.monitorId}:${base.category.toLowerCase()}:${discriminator}`, ...base };
}

function monitorHealth(findings: AnalysisFinding[], measurementCount: number): AnalysisHealth {
  if (findings.some((item) => item.severity === "CRITICAL")) return "CRITICAL";
  if (findings.some((item) => item.severity === "WARNING")) return "DEGRADED";
  return measurementCount < analysisLimits.minimumAvailabilitySamples ? "INSUFFICIENT_DATA" : "HEALTHY";
}

export function analyzeMonitor(monitor: AnalysisMonitorInput, from: Date, to: Date): MonitorAnalysis {
  const measurements = monitor.measurements
    .filter((item) => Number.isFinite(item.completedAt.getTime()) && item.completedAt >= from && item.completedAt <= to && (item.latencyMs === null || item.latencyMs >= 0))
    .sort((left, right) => left.completedAt.getTime() - right.completedAt.getTime());
  const successful = measurements.filter((item) => item.success);
  const failed = measurements.filter((item) => !item.success);
  const latencies = successful.flatMap((item) => item.latencyMs === null ? [] : [item.latencyMs]);
  const findings: AnalysisFinding[] = [];
  const sampledAvailabilityPercent = measurements.length ? round((successful.length / measurements.length) * 100) : null;

  if (measurements.length < analysisLimits.minimumAvailabilitySamples) {
    findings.push(finding({
      monitorId: monitor.id, category: "DATA_QUALITY", severity: "INFO", confidence: "LOW", classification: "OBSERVATION",
      title: "Not enough checks yet",
      observation: `NetPulse has ${measurements.length} usable ${measurements.length === 1 ? "check" : "checks"} in this window. It needs ${analysisLimits.minimumAvailabilitySamples} to judge reliability and ${analysisLimits.minimumBaselineSamples} to compare speed.`,
      possibleExplanations: [], recommendation: "Let the monitor run for longer, then look again.",
      evidence: measurementEvidence(measurements),
    }, "insufficient-samples"));
  } else if (sampledAvailabilityPercent !== null && sampledAvailabilityPercent < 99) {
    const severity = sampledAvailabilityPercent < 90 ? "CRITICAL" : "WARNING";
    findings.push(finding({
      monitorId: monitor.id, category: "AVAILABILITY", severity, confidence: quality(measurements.length), classification: "OBSERVATION",
      title: severity === "CRITICAL" ? "Many checks failed" : "Some checks failed",
      observation: `${successful.length} of ${measurements.length} checks worked (${sampledAvailabilityPercent}%).`,
      possibleExplanations: ["The service, the network, or the computer running the checks may have had short interruptions."],
      recommendation: "Look at when the failed checks happened, then check the service and the network at those times.",
      evidence: measurementEvidence(failed),
    }, "sampled-availability"));
  }

  let baseline: MonitorAnalysis["baseline"] = null;
  if (latencies.length >= analysisLimits.minimumBaselineSamples) {
    const split = Math.floor(latencies.length * 0.7);
    const baselineValues = latencies.slice(0, split);
    const recentValues = latencies.slice(split);
    const baselineAverage = average(baselineValues)!;
    const recentAverage = average(recentValues)!;
    const changePercent = baselineAverage > 0 ? ((recentAverage - baselineAverage) / baselineAverage) * 100 : 0;
    baseline = { baselineSampleCount: baselineValues.length, recentSampleCount: recentValues.length, baselineAverageLatencyMs: round(baselineAverage), recentAverageLatencyMs: round(recentAverage), changePercent: round(changePercent) };
    const difference = recentAverage - baselineAverage;
    if (baselineAverage > 0 && recentAverage >= baselineAverage * 1.5 && difference >= 50) {
      const severity = recentAverage >= baselineAverage * 2 && difference >= 100 ? "CRITICAL" : "WARNING";
      const recentMeasurements = successful.filter((item) => item.latencyMs !== null).slice(-recentValues.length);
      findings.push(finding({
        monitorId: monitor.id, category: "LATENCY", severity, confidence: quality(latencies.length), classification: "OBSERVATION",
        title: severity === "CRITICAL" ? "Much slower than usual" : "Slower than usual",
        observation: `Recent replies took ${round(recentAverage)} ms on average, up from ${round(baselineAverage)} ms earlier (${round(changePercent)}% slower).`,
        possibleExplanations: ["The service or the network may be busier than before."],
        recommendation: "Run Inspect HTTP and Trace route to see which part is slow.",
        evidence: measurementEvidence(recentMeasurements),
      }, "latency-baseline"));
    }
  }

  if (failed.length >= 3) {
    const counts = new Map<string, number>();
    for (const item of failed) counts.set(item.errorCode ?? "UNKNOWN", (counts.get(item.errorCode ?? "UNKNOWN") ?? 0) + 1);
    const [code, count] = [...counts].sort((left, right) => right[1] - left[1])[0];
    if (count >= 3) findings.push(finding({
      monitorId: monitor.id, category: "CONNECTION", severity: count >= 5 ? "CRITICAL" : "WARNING", confidence: quality(failed.length), classification: "OBSERVATION",
      title: "The same error keeps happening",
      observation: `${count} failed checks gave the error ${code}.`,
      possibleExplanations: ["The service, its address, or the network may have a lasting problem. The error alone does not show which."],
      recommendation: "Run the diagnostics for this monitor to see which step fails.",
      evidence: measurementEvidence(failed.filter((item) => (item.errorCode ?? "UNKNOWN") === code)),
    }, `connection-${code}`));
  }

  const outages = monitor.outages.filter((item) => item.startedAt <= to && (item.endedAt === null || item.endedAt >= from)).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  if (outages.length >= 2) findings.push(finding({
    monitorId: monitor.id, category: "OUTAGE", severity: outages.length >= 4 || outages.some((item) => item.endedAt === null) ? "CRITICAL" : "WARNING", confidence: outages.length >= 4 ? "HIGH" : "MEDIUM", classification: "CONFIRMED_FINDING",
    title: outages.some((item) => item.endedAt === null) ? "Down again" : "Went down more than once",
    observation: `It went down ${outages.length} times in this window${outages.some((item) => item.endedAt === null) ? " and is still down" : ""}.`,
    possibleExplanations: ["The service or the network could be the cause. The outages alone do not show which."],
    recommendation: "Check the service first, then run the diagnostics and compare the outage times.",
    evidence: outages.slice(-analysisLimits.maximumEvidencePerFinding).map((item) => ({ kind: "OUTAGE", id: item.id, occurredAt: item.startedAt.toISOString(), summary: `${item.endedAt ? "Recovered" : "Active"} outage after ${item.failureCount} consecutive failures` })),
  }, "recurring-outages"));

  const diagnostics = monitor.diagnostics.filter((item) => item.startedAt >= from && item.startedAt <= to).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  for (const kind of ["DNS", "HTTP", "TLS"] as const) {
    const diagnostic = diagnostics.find((item) => item.kind === kind && isUsableDiagnostic(item));
    if (!diagnostic) continue;
    const result = safeDiagnosticResult(diagnostic.resultJson);
    const evidence = [{ kind: "DIAGNOSTIC" as const, id: diagnostic.id, occurredAt: diagnostic.startedAt.toISOString(), summary: `${kind} diagnostic ${diagnostic.status.toLowerCase()}${diagnostic.errorCode ? ` (${diagnostic.errorCode})` : ""}` }];
    if (kind === "DNS" && (diagnostic.status === "FAILED" || (isDnsResult(result) && result.recordStatus.A === "FAILED" && result.recordStatus.AAAA === "FAILED"))) {
      findings.push(finding({ monitorId: monitor.id, category: "DNS", severity: "WARNING", confidence: "HIGH", classification: "CONFIRMED_FINDING", title: "Address lookup failed", observation: "The latest DNS check could not turn the name into an address.", possibleExplanations: ["The name may be wrong, or the DNS service may not have been reachable."], recommendation: "Check the spelling of the name, then run Resolve DNS again.", evidence }, diagnostic.id));
    }
    if (kind === "HTTP" && isHttpResult(result)) {
      if (result.statusCode >= 400) findings.push(finding({ monitorId: monitor.id, category: "HTTP", severity: result.statusCode >= 500 ? "CRITICAL" : "WARNING", confidence: "HIGH", classification: "CONFIRMED_FINDING", title: `The website answered with error ${result.statusCode}`, observation: `The latest HTTP check got status ${result.statusCode}.`, possibleExplanations: [result.statusCode >= 500 ? "Something went wrong inside the service." : "The service refused the request or could not find the page."], recommendation: "Look at the service's own logs for that time.", evidence }, diagnostic.id));
      if (result.timings.timeToFirstByteMs >= 2_000) findings.push(finding({ monitorId: monitor.id, category: "HTTP", severity: "WARNING", confidence: "HIGH", classification: "OBSERVATION", title: "The website is slow to answer", observation: `It took ${result.timings.timeToFirstByteMs} ms to start answering the latest HTTP check.`, possibleExplanations: ["The service or the network could be slow. This time alone does not show which."], recommendation: "Run Inspect HTTP and look for the slowest step.", evidence }, `${diagnostic.id}-ttfb`));
    }
    if (kind === "TLS" && isTlsResult(result)) {
      const certificate = result.certificate;
      const invalid = certificate.validityStatus !== "VALID" || !result.authorized || !result.hostnameMatched;
      if (invalid || certificate.daysRemaining <= 30) {
        const severity = invalid || certificate.daysRemaining <= 7 ? "CRITICAL" : "WARNING";
        findings.push(finding({ monitorId: monitor.id, category: "TLS", severity, confidence: "HIGH", classification: "CONFIRMED_FINDING", title: invalid ? "Security certificate problem" : "Security certificate expires soon", observation: `The certificate is ${certificate.validityStatus.toLowerCase().replaceAll("_", " ")} with ${certificate.daysRemaining} days left. It is ${result.authorized ? "trusted" : "not trusted"} and ${result.hostnameMatched ? "matches" : "does not match"} the website name.`, possibleExplanations: invalid ? ["It may have expired, not have started yet, come from an untrusted issuer, or belong to another website."] : [], recommendation: invalid ? "Check the certificate's dates, issuer and website name before relying on this service." : "Renew the certificate before it expires, then run Inspect TLS again.", evidence }, diagnostic.id));
      }
    }
  }

  findings.sort((left, right) => severityOrder[left.severity] - severityOrder[right.severity] || left.title.localeCompare(right.title));
  const health = monitorHealth(findings, measurements.length);
  const summary = health === "CRITICAL" ? "This monitor has a serious problem."
    : health === "DEGRADED" ? "This monitor needs attention."
      : health === "HEALTHY" ? "No problems found."
        : "Not enough checks yet to judge.";
  return {
    monitorId: monitor.id, monitorName: monitor.name, monitorKind: (["HTTP", "TCP", "ICMP"].includes(monitor.kind) ? monitor.kind : "HTTP") as MonitorAnalysis["monitorKind"],
    health, summary, measurementCount: measurements.length, successfulCount: successful.length, failedCount: failed.length,
    sampledAvailabilityPercent, averageLatencyMs: average(latencies) === null ? null : round(average(latencies)!), baseline,
    sourceCounts: { local: measurements.filter((item) => item.source !== "AGENT").length, agent: measurements.filter((item) => item.source === "AGENT").length },
    evidenceWindowTruncated: monitor.evidenceWindowTruncated ?? false,
    findings,
  };
}

function countMonitors(analyses: MonitorAnalysis[], health: AnalysisHealth, one: string, many: string) {
  const count = analyses.filter((item) => item.health === health).length;
  return `${count} ${count === 1 ? `monitor ${one}` : `monitors ${many}`}.`;
}

export function analyzeNetwork(monitors: AnalysisMonitorInput[], from: Date, to: Date, hours: number, limits: NetworkAnalysis["limits"] = { monitorsTruncated: false, maximumMonitors: monitors.length, maximumMeasurementsPerMonitor: 250, maximumOutagesPerMonitor: 100, maximumDiagnosticsPerMonitor: 50 }): NetworkAnalysis {
  const analyses = monitors.map((monitor) => analyzeMonitor(monitor, from, to));
  const findings = analyses.flatMap((monitor) => monitor.findings).sort((left, right) => severityOrder[left.severity] - severityOrder[right.severity] || left.title.localeCompare(right.title)).slice(0, analysisLimits.maximumFindings);
  const health: AnalysisHealth = analyses.some((item) => item.health === "CRITICAL") ? "CRITICAL"
    : analyses.some((item) => item.health === "DEGRADED") ? "DEGRADED"
      : !analyses.length || analyses.every((item) => item.health === "INSUFFICIENT_DATA") ? "INSUFFICIENT_DATA" : "HEALTHY";
  const summary = !analyses.length ? "Add a monitor to see an analysis."
    : health === "CRITICAL" ? countMonitors(analyses, "CRITICAL", "has a serious problem", "have serious problems")
      : health === "DEGRADED" ? countMonitors(analyses, "DEGRADED", "needs attention", "need attention")
        : health === "HEALTHY" ? "No problems found."
          : "Not enough checks yet to judge.";
  return { generatedAt: to.toISOString(), window: { from: from.toISOString(), to: to.toISOString(), hours }, health, summary, analyzedMonitorCount: analyses.length, limits, findings, monitors: analyses, assistance: { enabled: false, status: "DISABLED", provider: null, message: "AI assistance is disabled. All displayed conclusions come from deterministic rules and stored evidence." } };
}
