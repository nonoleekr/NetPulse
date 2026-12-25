import { createPrivateKey, sign } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import { z } from "zod";
import { agentAuthenticationPayload, type CoordinatorAgentMessage } from "@netpulse/contracts";
import { agentConfig, assertLoopbackCoordinator } from "./config.js";
import type { AgentCredentials } from "./credentials.js";
import { executeTask } from "./probes.js";
import { reconnectDelay } from "./reconnect.js";

const envelope = z.object({ type: z.string(), protocolVersion: z.literal(1) }).passthrough();
/** Shorter sessions count as failed attempts, so two agents sharing credentials cannot replace each other forever. */
const stableSessionMs = 10_000;

/** Resolves with how long an authenticated session lasted. Rejects if it never authenticated. */
async function connect(credentials: AgentCredentials, signal: AbortSignal) {
  const coordinator = assertLoopbackCoordinator(agentConfig.coordinatorUrl);
  const wsUrl = new URL("/agent/ws", coordinator); wsUrl.protocol = "ws:";
  return new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const controllers = new Map<string, AbortController>();
    const stop = () => socket.terminate();
    let authenticatedAt = 0;
    let failure: Error | undefined;
    let sessionId = "";
    let heartbeat: NodeJS.Timeout | undefined;
    let sequence = 0;
    socket.once("open", () => console.info("NetPulse agent connected to loopback coordinator"));
    socket.on("message", async (raw) => {
      let message: CoordinatorAgentMessage;
      try { const parsed = envelope.parse(JSON.parse(raw.toString())); message = parsed as CoordinatorAgentMessage; } catch { socket.close(4002, "Malformed coordinator message"); return; }
      if (message.type === "coordinator.challenge") {
        const signedAt = new Date().toISOString();
        const signature = sign(null, Buffer.from(agentAuthenticationPayload(credentials.agentId, message.nonce, signedAt)), createPrivateKey(credentials.privateKey)).toString("base64");
        socket.send(JSON.stringify({ type: "agent.authenticate", protocolVersion: 1, agentId: credentials.agentId, nonce: message.nonce, signedAt, signature }));
      } else if (message.type === "coordinator.authenticated") {
        sessionId = message.sessionId;
        authenticatedAt = performance.now();
        heartbeat = setInterval(() => socket.send(JSON.stringify({ type: "agent.heartbeat", protocolVersion: 1, agentId: credentials.agentId, sessionId, sequence: sequence++, occurredAt: new Date().toISOString(), health: controllers.size < agentConfig.maxConcurrentProbes ? "OK" : "DEGRADED" })), message.heartbeatIntervalMs);
      } else if (message.type === "coordinator.task") {
        if (!sessionId || controllers.has(message.task.id)) return;
        if (controllers.size >= agentConfig.maxConcurrentProbes) {
          const occurredAt = new Date().toISOString();
          socket.send(JSON.stringify({ type: "agent.result", protocolVersion: 1, agentId: credentials.agentId, sessionId, taskId: message.task.id, startedAt: occurredAt, completedAt: occurredAt, result: { success: false, latencyMs: null, errorCode: "AGENT_BUSY", errorMessage: "Agent probe concurrency limit reached" } }));
          return;
        }
        const controller = new AbortController(); controllers.set(message.task.id, controller);
        const startedAt = new Date().toISOString();
        const result = await executeTask(message.task, controller.signal, agentConfig.allowLoopbackFixtures);
        controllers.delete(message.task.id);
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "agent.result", protocolVersion: 1, agentId: credentials.agentId, sessionId, taskId: message.task.id, startedAt, completedAt: new Date().toISOString(), result }));
      } else if (message.type === "coordinator.cancel") controllers.get(message.taskId)?.abort();
    });
    // "close" always follows, and decides whether this counted as a session.
    socket.on("error", (error) => { failure = error; });
    socket.once("close", () => {
      if (heartbeat) clearInterval(heartbeat);
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      signal.removeEventListener("abort", stop);
      if (authenticatedAt) resolve(performance.now() - authenticatedAt); else reject(failure ?? new Error("The coordinator closed the connection before authentication"));
    });
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
  });
}

/** Keeps a session open until the signal aborts. Throws once too many attempts in a row have failed. */
export async function runAgent(credentials: AgentCredentials, signal: AbortSignal) {
  let failures = 0;
  while (!signal.aborted) {
    try {
      failures = await connect(credentials, signal) >= stableSessionMs ? 0 : failures + 1;
    } catch (error) {
      if (signal.aborted) return;
      failures += 1;
      console.error(error instanceof Error ? error.message : "Agent connection failed");
    }
    if (failures >= agentConfig.maxReconnectAttempts) throw new Error("Stopped after too many failed connection attempts");
    await delay(reconnectDelay(failures, agentConfig.maxReconnectDelayMs), undefined, { signal }).catch(() => undefined);
  }
}
