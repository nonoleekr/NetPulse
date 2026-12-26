export type Measurement = {
  id?: string;
  success: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  errorCode: string | null;
  completedAt: string;
  source?: "LOCAL" | "AGENT";
  agentId?: string | null;
};
export type Monitor = {
  id: string;
  name: string;
  url: string;
  kind: "HTTP" | "TCP" | "ICMP";
  host: string | null;
  port: number | null;
  enabled: boolean;
  measurements: Measurement[];
  completedProbes: number;
  failedProbes: number;
  packetLossPercent: number | null;
  sampledAvailabilityPercent: number | null;
  status: "UP" | "DOWN" | "PAUSED" | "UNKNOWN";
  activeOutage: { id: string; startedAt: string; endedAt: string | null; failureCount: number; reason: string | null } | null;
  agentId: string | null;
};
export type History = {
  measurements: Measurement[];
  outages: { id: string; startedAt: string; endedAt: string | null }[];
  durationAvailabilityPercent: number;
  sampledAvailabilityPercent: number | null;
  packetLossPercent: number | null;
  averageLatencyMs: number | null;
  minimumLatencyMs: number | null;
  maximumLatencyMs: number | null;
  successfulProbes: number;
  failedProbes: number;
  outageCount: number;
};
export type Agent = {
  id: string;
  name: string;
  status: "ENROLLED" | "ONLINE" | "OFFLINE" | "SUSPENDED" | "REVOKED";
  platform: string;
  version: string;
  capabilities: Array<"HTTP" | "TCP" | "ICMP">;
  lastHeartbeatAt: string | null;
  credentialVersion: number;
};

/** The history periods a visitor can choose, by number of hours. */
export const historyWindows: Record<string, string> = { 1: "1 hour", 6: "6 hours", 24: "24 hours", 168: "7 days", 720: "30 days" };
