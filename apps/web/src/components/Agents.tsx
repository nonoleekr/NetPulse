import { useState } from "react";
import { errorMessage, request } from "../api";
import type { Agent, Monitor } from "../types";

type Props = { monitors: Monitor[]; onMonitorsChanged: () => Promise<unknown> };

export function Agents({ monitors, onMonitorsChanged }: Props) {
  const [adminToken, setAdminToken] = useState("");
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentError, setAgentError] = useState("");
  const [enrollmentToken, setEnrollmentToken] = useState<{ token: string; expiresAt: string } | null>(null);
  const [agentBusy, setAgentBusy] = useState(false);

  const adminRequest = <T,>(path: string, init?: RequestInit) => request<T>(path, {
    ...init,
    headers: { ...init?.headers, authorization: `Bearer ${adminToken}` },
  });
  const loadAgents = async () => {
    setAgentError("");
    try { setAgents(await adminRequest<Agent[]>("/admin/agents")); }
    catch (loadError) { setAgentError(errorMessage(loadError, "Could not load agents.")); }
  };
  const createEnrollment = async () => {
    setAgentBusy(true); setAgentError("");
    try { setEnrollmentToken(await adminRequest<{ token: string; expiresAt: string }>("/admin/agents/enrollment-tokens", { method: "POST" })); }
    catch (createError) { setAgentError(errorMessage(createError, "Could not create enrollment token.")); }
    finally { setAgentBusy(false); }
  };
  const changeAgent = async (agent: Agent, action: "activate" | "suspend" | "revoke") => {
    if (action === "revoke" && !window.confirm(`Revoke ${agent.name}? Its assigned monitors will return to local execution.`)) return;
    setAgentBusy(true); setAgentError("");
    try { await adminRequest(`/admin/agents/${agent.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) }); await loadAgents(); await onMonitorsChanged(); }
    catch (changeError) { setAgentError(errorMessage(changeError, "Could not update agent.")); }
    finally { setAgentBusy(false); }
  };
  const assignMonitor = async (agentId: string, monitorId: string) => {
    if (!monitorId) return;
    setAgentBusy(true); setAgentError("");
    try { await adminRequest(`/admin/agents/${agentId}/monitors/${monitorId}`, { method: "PUT" }); await onMonitorsChanged(); }
    catch (assignError) { setAgentError(errorMessage(assignError, "Could not assign monitor.")); }
    finally { setAgentBusy(false); }
  };

  return <section className="panel agents" aria-labelledby="agents-heading">
    <div className="section-heading"><div><p className="section-kicker">Remote execution</p><h2 id="agents-heading">Agent management</h2></div><span className="panel-note">Loopback prototype · cross-device disabled</span></div>
    <div className="agent-admin-controls">
      <label>Administrator token<input type="password" autoComplete="off" value={adminToken} onChange={(event) => setAdminToken(event.target.value)} placeholder="NETPULSE_ADMIN_TOKEN" /></label>
      <button type="button" disabled={!adminToken || agentBusy} onClick={() => void loadAgents()}>Load agents</button>
      <button type="button" className="secondary" disabled={!adminToken || agentBusy} onClick={() => void createEnrollment()}>Create enrollment</button>
    </div>
    <p className="muted">The token stays in this browser tab only and is never persisted by the dashboard.</p>
    {agentError && <p className="error" role="alert">{agentError}</p>}
    {enrollmentToken && <div className="enrollment-token" role="status"><strong>One-time enrollment token</strong><code>{enrollmentToken.token}</code><span>Expires {new Date(enrollmentToken.expiresAt).toLocaleString()}. It will not be shown again.</span></div>}
    <div className="agent-grid">
      {agents.map((agent) => <article className="agent-card" key={agent.id}>
        <div className="card-top"><div><h3>{agent.name}</h3><p>{agent.platform} · agent {agent.version}</p></div><span className={`pill ${agent.status.toLowerCase()}`}>{agent.status.toLowerCase()}</span></div>
        <p>{agent.capabilities.join(" · ")} · credential v{agent.credentialVersion}</p>
        <p className="muted">{agent.lastHeartbeatAt ? `Last heartbeat ${new Date(agent.lastHeartbeatAt).toLocaleString()}` : "No heartbeat received"}</p>
        <label>Assign compatible monitor<select aria-label={`Assign monitor to ${agent.name}`} defaultValue="" onChange={(event) => void assignMonitor(agent.id, event.target.value)}><option value="">Choose monitor</option>{monitors.filter((monitor) => agent.capabilities.includes(monitor.kind) && monitor.agentId !== agent.id).map((monitor) => <option key={monitor.id} value={monitor.id}>{monitor.name} ({monitor.kind})</option>)}</select></label>
        <div className="actions">{agent.status === "SUSPENDED" ? <button type="button" className="secondary" disabled={agentBusy} onClick={() => void changeAgent(agent, "activate")}>Activate</button> : <button type="button" className="secondary" disabled={agentBusy || agent.status === "REVOKED"} onClick={() => void changeAgent(agent, "suspend")}>Suspend</button>}<button type="button" className="secondary danger" disabled={agentBusy || agent.status === "REVOKED"} onClick={() => void changeAgent(agent, "revoke")}>Revoke</button></div>
      </article>)}
    </div>
  </section>;
}
