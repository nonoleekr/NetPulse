import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

export const websocketPaths = { dashboard: "/ws", agent: "/agent/ws" } as const;

/** The requested path, or null when the request target is not a valid URL. */
export function upgradePath(request: IncomingMessage) {
  try {
    return new URL(request.url ?? "/", "http://localhost").pathname;
  } catch {
    return null;
  }
}

/**
 * Each WebSocket server ignores paths it does not own. Node leaves an ignored
 * upgrade open and untracked, so close the ones that nobody owns.
 */
export function rejectUnknownUpgrades(server: HttpServer) {
  server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
    const path = upgradePath(request);
    if (path !== websocketPaths.dashboard && path !== websocketPaths.agent) socket.destroy();
  });
}
