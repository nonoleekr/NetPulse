import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";

const runDiagnostic = vi.hoisted(() => vi.fn());
vi.mock("./diagnostics.js", () => ({ runDiagnostic }));

import { app } from "./app.js";

it("cancels a diagnostic when the client disconnects before the response", async () => {
  runDiagnostic.mockImplementation(() => new Promise(() => undefined));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const client = request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path: "/api/monitors/one/diagnostics", method: "POST", headers: { "content-type": "application/json" } });
  client.on("error", () => undefined);
  client.end(JSON.stringify({ kind: "DNS" }));
  await vi.waitFor(() => expect(runDiagnostic).toHaveBeenCalled());
  const signal = runDiagnostic.mock.calls[0][2] as AbortSignal;
  expect(signal.aborted).toBe(false);
  client.destroy();
  await vi.waitFor(() => expect(signal.aborted).toBe(true));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
