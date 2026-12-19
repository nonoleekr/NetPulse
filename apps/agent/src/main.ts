import { platform, release } from "node:os";
import { agentConfig, assertLoopbackCoordinator } from "./config.js";
import { createKeyPair, loadCredentials, saveCredentials, type AgentCredentials } from "./credentials.js";
import { runAgent } from "./session.js";

const shutdown = new AbortController();

async function enroll(): Promise<AgentCredentials> {
  if (!agentConfig.enrollmentToken) throw new Error("NETPULSE_ENROLLMENT_TOKEN is required for first enrollment or credential rotation");
  const coordinator = assertLoopbackCoordinator(agentConfig.coordinatorUrl);
  const keys = createKeyPair();
  const response = await fetch(new URL("/api/agent-enrollment", coordinator), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: agentConfig.enrollmentToken, name: agentConfig.name, platform: `${platform()} ${release()}`, version: "0.1.0", capabilities: ["HTTP", "TCP", "ICMP"], publicKey: keys.publicKey }) });
  const payload = await response.json() as { data?: { id: string; credentialVersion: number }; error?: { message: string } };
  if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? "Enrollment failed");
  const credentials = { agentId: payload.data.id, privateKey: keys.privateKey, publicKey: keys.publicKey, credentialVersion: payload.data.credentialVersion };
  await saveCredentials(agentConfig.credentialPath, credentials);
  return credentials;
}

async function main() {
  let credentials = await loadCredentials(agentConfig.credentialPath);
  if (!credentials || agentConfig.enrollmentToken) credentials = await enroll();
  await runAgent(credentials, shutdown.signal);
}

process.once("SIGINT", () => shutdown.abort()); process.once("SIGTERM", () => shutdown.abort());
void main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
