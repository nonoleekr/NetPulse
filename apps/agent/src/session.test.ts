import { generateKeyPairSync } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { agentConfig } from "./config.js";
import { runAgent } from "./session.js";

const original = { ...agentConfig };
const credentials = { agentId: "agent-1", publicKey: "", credentialVersion: 1, privateKey: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
let server: WebSocketServer | undefined;

afterEach(async () => {
  Object.assign(agentConfig, original);
  vi.restoreAllMocks();
  for (const client of server?.clients ?? []) client.terminate();
  await new Promise<void>((resolve) => server ? server.close(() => resolve()) : resolve());
});

async function coordinator(onAuthenticate: (socket: WebSocket) => void) {
  server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  server.on("connection", (socket) => {
    socket.send(JSON.stringify({ type: "coordinator.challenge", protocolVersion: 1, nonce: "nonce", issuedAt: new Date().toISOString() }));
    socket.once("message", () => onAuthenticate(socket));
  });
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  agentConfig.coordinatorUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("agent session", () => {
  it("stops after repeated authentication rejections", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    Object.assign(agentConfig, { maxReconnectAttempts: 3, maxReconnectDelayMs: 5 });
    let attempts = 0;
    await coordinator((socket) => { attempts += 1; socket.close(4003, "Authentication failed"); });
    await expect(runAgent(credentials, new AbortController().signal)).rejects.toThrow("too many failed");
    expect(attempts).toBe(3);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("before authentication"));
  });

  it("closes a connected session when asked to shut down", async () => {
    const shutdown = new AbortController();
    const closed = new Promise<void>((resolve) => void coordinator((socket) => {
      socket.once("close", () => resolve());
      socket.send(JSON.stringify({ type: "coordinator.authenticated", protocolVersion: 1, agentId: "agent-1", sessionId: "s", sessionGeneration: 1, heartbeatIntervalMs: 10 }));
      socket.once("message", () => shutdown.abort());
    }).then(async () => { await runAgent(credentials, shutdown.signal); resolve(); }));
    await closed;
    await vi.waitFor(() => expect(server!.clients.size).toBe(0));
  });
});
