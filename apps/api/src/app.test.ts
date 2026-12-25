import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "./app.js";

describe("health", () => {
  it("reports API health", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("ok");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  describe("history validation", () => {
    it("keeps agent administration disabled without an explicit admin token", async () => {
      const response = await request(app).get("/api/admin/agents");
      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe("ADMIN_DISABLED");
    });

    it("rejects unbounded history windows before querying the database", async () => {
      const response = await request(app).get("/api/monitors/monitor-1/history?hours=721");
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("returns a structured not-found error", async () => {
      const response = await request(app).get("/api/does-not-exist");
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
      expect(response.headers["x-request-id"]).toBeTruthy();
    });

    it("rejects diagnostic requests with an unknown kind", async () => {
      const response = await request(app)
        .post("/api/monitors/monitor-1/diagnostics")
        .send({ kind: "PORT_SCAN" });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  describe("local request checks", () => {
    it.each(["localhost:4000", "127.0.0.1:4000", "[::1]:4000", "localhost"])("answers when called as %s", async (host) => {
      expect((await request(app).get("/api/monitors").set("Host", host)).status).toBe(200);
    });

    it.each(["example.com", "example.com:4000", "localhost.example.com", "127.0.0.1.example.com", "not a host"])(
      "refuses to answer when called as %s",
      async (host) => {
        const response = await request(app).get("/api/monitors").set("Host", host);
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe("HOST_NOT_ALLOWED");
      },
    );

    it.each(["https://example.com", "http://localhost.example.com", "null"])("refuses changes from a page at %s", async (origin) => {
      const response = await request(app).post("/api/monitors/monitor-1/probe").set("Origin", origin);
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
    });

    it("refuses reads from another site, before they count towards the request limit", async () => {
      const fromPage = await request(app).get("/api/monitors").set("Origin", "https://example.com");
      const fromImage = await request(app).get("/api/monitors").set("Sec-Fetch-Site", "cross-site");
      expect([fromPage.status, fromImage.status]).toEqual([403, 403]);
      // 127.0.0.1 and localhost are different sites to a browser, but both are this computer.
      const dashboard = await request(app).get("/api/monitors").set("Origin", "http://127.0.0.1:5173").set("Sec-Fetch-Site", "cross-site");
      expect(dashboard.status).toBe(200);
    });

    it.each([undefined, "http://localhost:5173", "http://127.0.0.1:9000"])("accepts changes when Origin is %s", async (origin) => {
      const call = request(app).post("/api/monitors/does-not-exist/probe");
      if (origin) call.set("Origin", origin);
      expect((await call).status).toBe(404);
    });

    it("explains a request without a JSON body", async () => {
      const response = await request(app).post("/api/monitors").set("Content-Type", "text/plain").send("{}");
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    });
  });

  it("serves the dashboard API to a proxy but keeps agent endpoints on loopback", async () => {
    const proxied = createServer((incoming, response) => {
      Object.defineProperty(incoming.socket, "remoteAddress", { value: "172.18.0.3", configurable: true });
      app(incoming, response);
    });
    expect((await request(proxied).get("/api/monitors")).status).toBe(200);
    expect((await request(proxied).get("/api/analysis")).status).toBe(200);
    expect((await request(proxied).get("/api/admin/agents")).body.error.code).toBe("LOOPBACK_ONLY");
    expect((await request(proxied).post("/api/agent-enrollment").send({})).body.error.code).toBe("LOOPBACK_ONLY");
  });
});
