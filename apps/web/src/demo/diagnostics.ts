import type { DiagnosticKind, DiagnosticResult, DiagnosticRun } from "@netpulse/contracts";
import { createId, type DemoMonitor } from "./sample-data";

const day = 24 * 60 * 60_000;

function createResult(kind: DiagnosticKind, monitor: DemoMonitor, hostname: string, now: number): DiagnosticResult {
  switch (kind) {
    case "DNS":
      return { kind, hostname, records: { A: ["192.0.2.10"], AAAA: ["2001:db8::10"] }, recordStatus: { A: "RESOLVED", AAAA: "RESOLVED" } };
    case "ROUTE":
      return {
        kind, hostname, platform: "sample", command: "traceroute", reachedDestination: true,
        hops: ["192.0.2.1", "198.51.100.7", "203.0.113.20", "192.0.2.10"].map((address, index) => ({ hop: index + 1, address, latencyMs: 2 + index * 5, responsive: true })),
      };
    case "HTTP":
      return {
        kind, requestedUrl: monitor.url, finalUrl: monitor.url, method: "GET", statusCode: 200, redirectCount: 0, redirects: [],
        responseBytes: 18_432, responseTruncated: false, httpVersion: "1.1", remoteAddress: "192.0.2.10",
        timings: { dnsLookupMs: 6, tcpConnectMs: 18, tlsHandshakeMs: 31, timeToFirstByteMs: monitor.typicalLatencyMs, totalMs: monitor.typicalLatencyMs + 12 },
      };
    case "TLS":
      return {
        kind, hostname, port: 443, authorized: true, authorizationError: null, hostnameMatched: true, hostnameError: null,
        protocol: "TLSv1.3", cipher: "TLS_AES_256_GCM_SHA384", alpnProtocol: null,
        certificate: {
          subjectCommonName: hostname, issuerCommonName: "Sample Certificate Authority", subjectAltNames: [hostname],
          validFrom: new Date(now - 78 * day).toISOString(), validTo: new Date(now + 12 * day).toISOString(),
          daysRemaining: 12, validityStatus: "VALID", fingerprint256: null, serialNumber: null,
        },
        timings: { dnsLookupMs: 6, tcpConnectMs: 18, tlsHandshakeMs: 31, totalMs: 55 },
      };
  }
}

/** A monitor that is down fails its HTTP and TLS checks too, so the demo stays consistent. */
export function createDiagnostic(kind: DiagnosticKind, monitor: DemoMonitor, now: number): DiagnosticRun {
  const hostname = monitor.kind === "HTTP" ? new URL(monitor.url).hostname : monitor.host ?? "";
  const down = monitor.outages.some((outage) => outage.endedAt === null) && (kind === "HTTP" || kind === "TLS");
  return {
    id: createId("diagnostic"), monitorId: monitor.id, kind, capability: kind,
    status: down ? "FAILED" : "COMPLETED",
    startedAt: new Date(now).toISOString(), completedAt: new Date(now).toISOString(), durationMs: down ? 5000 : 64,
    result: down ? null : createResult(kind, monitor, hostname, now),
    errorCode: down ? "TIMEOUT" : null, errorMessage: down ? "The sample service did not answer in time." : null,
  };
}
