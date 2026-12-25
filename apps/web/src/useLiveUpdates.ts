import { useEffect, useRef, useState } from "react";
import type { WebSocketEvent } from "@netpulse/contracts";
import { isDemo, websocketUrl } from "./api";

export type ConnectionStatus = "live" | "reconnecting" | "offline";
type Handlers = { onOpen: () => Promise<unknown>; onMonitorChanged: (monitorId: string) => void };

/** Keeps one WebSocket open for the page's lifetime, always calling the latest handlers. */
export function useLiveUpdates(latest: Handlers) {
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("reconnecting");
  const handlers = useRef(latest);
  useEffect(() => { handlers.current = latest; });

  useEffect(() => {
    let disposed = false;
    if (isDemo) {
      let stop: (() => void) | undefined;
      void import("./demo/server").then(({ startDemoUpdates }) => {
        if (disposed) return;
        stop = startDemoUpdates((monitorId) => handlers.current.onMonitorChanged(monitorId));
        setConnectionStatus("live");
      });
      return () => { disposed = true; stop?.(); };
    }
    let socket: WebSocket | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let reconnectAttempt = 0;
    const connect = () => {
      if (disposed) return;
      setConnectionStatus("reconnecting");
      const currentSocket = new WebSocket(websocketUrl);
      socket = currentSocket;
      currentSocket.onopen = () => {
        reconnectAttempt = 0;
        setConnectionStatus("live");
        void handlers.current.onOpen().catch(() => setConnectionStatus("offline"));
      };
      currentSocket.onmessage = (message) => {
        try {
          const event = JSON.parse(message.data) as WebSocketEvent;
          if (event.type === "measurement.completed" || event.type === "outage.started" || event.type === "outage.recovered" || event.type === "monitor.status_changed") {
            handlers.current.onMonitorChanged(event.payload.monitorId);
          }
        } catch {
          setConnectionStatus("offline");
        }
      };
      currentSocket.onerror = () => setConnectionStatus("offline");
      currentSocket.onclose = () => {
        if (disposed) return;
        setConnectionStatus("offline");
        const delay = Math.min(5000, 250 * 2 ** reconnectAttempt);
        reconnectAttempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      };
    };
    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close(1000, "Dashboard closed");
    };
  }, []);

  return connectionStatus;
}
