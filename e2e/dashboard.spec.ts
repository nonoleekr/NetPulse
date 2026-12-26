import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";

// Fixed API data covers dashboard states that the real fixture server cannot
// produce on demand, such as outages, findings and enrolled agents.
const at = "2026-12-18T10:00:00.000Z";
const base = { enabled: true, host: null, port: null, url: "", completedProbes: 2, failedProbes: 0, packetLossPercent: 0, sampledAvailabilityPercent: 100, activeOutage: null, agentId: null };
const measurement = { id: "m1", success: true, latencyMs: 42, statusCode: 200, errorCode: null, completedAt: at, source: "LOCAL" };
const monitors = [
  { ...base, id: "web", name: "Web", kind: "HTTP", url: "https://web.test", status: "UP", measurements: [measurement] },
  { ...base, id: "db", name: "Database", kind: "TCP", host: "db.test", port: 5432, status: "DOWN",
    measurements: [{ ...measurement, id: "m2", success: false, latencyMs: null, source: "AGENT" }],
    activeOutage: { id: "o1", startedAt: at, endedAt: null, failureCount: 3, reason: null } },
  { ...base, id: "router", name: "Router", kind: "ICMP", host: "10.0.0.1", status: "PAUSED", enabled: false, measurements: [] },
];
const agent = { id: "a1", name: "Lab agent", status: "ONLINE", platform: "linux", version: "1.0.0", capabilities: ["HTTP", "TCP"], lastHeartbeatAt: null, credentialVersion: 1 };
const analysis = {
  generatedAt: at, window: { from: at, to: at, hours: 24 }, health: "DEGRADED", summary: "Database is failing.", analyzedMonitorCount: 1,
  limits: { monitorsTruncated: true }, assistance: { enabled: false, status: "DISABLED", provider: null, message: "No AI used." },
  findings: [{ id: "f1", monitorId: "db", category: "OUTAGE", severity: "CRITICAL", confidence: "STRONG", classification: "OBSERVED_FACT", title: "Repeated failures", observation: "Three probes failed.", possibleExplanations: ["Port closed."], recommendation: "Check the service.", evidence: [{ kind: "OUTAGE", id: "o1", occurredAt: at, summary: "Outage began" }] }],
  monitors: [{ monitorId: "db", monitorName: "Database", monitorKind: "TCP", measurementCount: 9, sourceCounts: { local: 4, agent: 5 }, evidenceWindowTruncated: false, baseline: { recentAverageLatencyMs: 80, baselineAverageLatencyMs: 40, changePercent: 100 } }],
};

type Call = { method: string; path: string; body: unknown; authorization?: string };

async function open(page: Page, overrides: Record<string, { status?: number; data?: unknown; error?: string }> = {}) {
  const calls: Call[] = [];
  let socket: WebSocketRoute | undefined;
  await page.routeWebSocket(/\/ws$/, (route) => { socket = route; });
  await page.route(/\/api\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, "") + url.search;
    const key = `${request.method()} ${path}`;
    calls.push({ method: request.method(), path, body: request.postDataJSON(), authorization: request.headers().authorization });
    const monitor = monitors.find((item) => path === `/monitors/${item.id}`);
    const data = path === "/monitors" && request.method() === "GET" ? monitors
      : path.startsWith("/analysis") ? analysis
      : path === "/admin/agents" ? [agent]
      : path.includes("/history") ? { measurements: [measurement], outages: path.includes("/db/") ? [{ id: "o0", startedAt: at, endedAt: null }] : [], sampledAvailabilityPercent: 99.5, packetLossPercent: 0.5, outageCount: 7 }
      : monitor ?? {};
    const override = overrides[key];
    await route.fulfill({
      status: override?.status ?? 200,
      headers: { "access-control-allow-origin": "*" },
      json: override?.error ? { error: { message: override.error } } : { data: override?.data ?? data },
    });
  });
  await page.goto("/");
  await expect(page.locator(".card")).toHaveCount(3);
  return { calls, send: (event: unknown) => socket!.send(JSON.stringify(event)) };
}

const card = (page: Page, name: string) => page.locator(".card").filter({ has: page.getByRole("heading", { name }) });

test("monitor cards show each kind, status, source and outage", async ({ page }) => {
  await open(page);
  await expect(page.getByText("Live updates")).toBeVisible();
  await expect(page.getByText("3 configured")).toBeVisible();
  for (const text of ["HTTP · https://web.test", "Up", "42 ms", "latest response · from this computer", "99.5%", "0.5%", "7outages"]) await expect(card(page, "Web")).toContainText(text);
  for (const text of ["TCP · db.test:5432", "Down", "latest check failed · from an agent", "3 consecutive failures", "ongoing"]) await expect(card(page, "Database")).toContainText(text);
  for (const text of ["ICMP · 10.0.0.1", "Paused", "awaiting first probe"]) await expect(card(page, "Router")).toContainText(text);
  await expect(card(page, "Router").getByRole("button", { name: "Resume" })).toBeVisible();
});

test("the form sends only the fields for the chosen probe type", async ({ page }) => {
  const { calls } = await open(page);
  await page.getByLabel("Monitor name").fill("Cache");
  await page.getByLabel("Probe type").selectOption("TCP");
  await page.getByLabel("Host", { exact: true }).fill("cache.test");
  await page.getByLabel("TCP port").fill("6379");
  await page.getByRole("button", { name: "Start monitoring" }).click();
  await expect.poll(() => calls.find((call) => call.method === "POST")?.body).toEqual({ name: "Cache", kind: "TCP", host: "cache.test", port: 6379, intervalSeconds: 30, timeoutMs: 5000 });
  await page.getByLabel("Probe type").selectOption("ICMP");
  await expect(page.getByLabel("TCP port")).toHaveCount(0);
});

test("a rejected monitor action is reported and leaves the card usable", async ({ page }) => {
  await open(page, { "PATCH /monitors/web": { status: 409, error: "Monitor is busy." } });
  await card(page, "Web").getByRole("button", { name: "Pause" }).click();
  await expect(card(page, "Web").getByRole("alert")).toHaveText("Monitor is busy.");
  await expect(page.getByRole("alert")).toBeInViewport();
  await expect(card(page, "Web").getByRole("button", { name: "Pause" })).toBeEnabled();
});

test("a rejected new monitor is reported beside the form", async ({ page }) => {
  await open(page, { "POST /monitors": { status: 400, error: "That address is not allowed." } });
  await page.getByRole("button", { name: "Start monitoring" }).click();
  await expect(page.getByRole("region", { name: "Add a monitor" }).getByRole("alert")).toHaveText("That address is not allowed.");
  await page.getByLabel("Probe type").selectOption("TCP");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("diagnostics offer only the checks that fit the monitor", async ({ page }) => {
  await open(page, { "POST /monitors/db/diagnostics": { data: { id: "d1", kind: "DNS", status: "COMPLETED", startedAt: at, durationMs: 5, errorMessage: null, result: { kind: "DNS", records: { A: ["10.0.0.9"], AAAA: [] }, recordStatus: { A: "FOUND", AAAA: "NO_DATA" } } } } });
  await expect(page.getByRole("button", { name: "Resolve DNS" })).toBeDisabled();
  await page.getByLabel("Diagnostic monitor").selectOption("db");
  await expect(page.getByRole("button", { name: "Inspect HTTP" })).toBeDisabled();
  await page.getByRole("button", { name: "Resolve DNS" }).click();
  for (const text of ["DNS · COMPLETED", "A: 10.0.0.9 (found)", "AAAA: No records"]) await expect(page.locator(".diagnostic-result")).toContainText(text);
  await page.getByLabel("Diagnostic monitor").selectOption("web");
  await expect(page.locator(".diagnostic-result")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Inspect TLS" })).toBeEnabled();
});

test("a refresh that finishes after a delete does not bring the monitor back", async ({ page }) => {
  const { send } = await open(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/api\/monitors\/web$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await held;
    await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: monitors[0] } });
  });
  const refresh = page.waitForRequest((request) => request.method() === "GET" && request.url().endsWith("/monitors/web"));
  send({ type: "measurement.completed", occurredAt: at, payload: { monitorId: "web", measurementId: "m9", completedAt: at, success: true } });
  const late = (await refresh).response();
  page.once("dialog", (dialog) => dialog.accept());
  await card(page, "Web").getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "Web")).toHaveCount(0);
  release();
  await (await late)!.finished();
  await page.waitForTimeout(200);
  await expect(card(page, "Web")).toHaveCount(0);
});

test("a slow earlier analysis does not replace the window chosen since", async ({ page }) => {
  await open(page, { "GET /analysis?hours=720": { data: { ...analysis, summary: "Thirty day summary." } } });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/analysis\?hours=168/, async (route) => {
    await held;
    await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { data: { ...analysis, summary: "Seven day summary." } } });
  });
  const section = page.locator("section.analysis");
  await page.getByLabel("Analysis window").selectOption("168");
  await page.getByLabel("Analysis window").selectOption("720");
  await expect(section).toContainText("Thirty day summary.");
  const late = page.waitForResponse(/analysis\?hours=168/);
  release();
  await (await late).finished();
  await expect(section).toContainText("Thirty day summary.");
  await expect(section).not.toContainText("Seven day summary.");
});

test("analysis shows findings, evidence, limits and baselines for the chosen window", async ({ page }) => {
  const { calls } = await open(page);
  const section = page.locator("section.analysis");
  for (const text of ["degraded", "Database is failing.", "too many results", "Repeated failures", "Critical · strong evidence", "Port closed.", "Check the service.", "Supporting evidence (1)", "4 local / 5 agent", "80 ms recent vs 40 ms usual (100%)"]) await expect(section).toContainText(text);
  await page.getByLabel("Analysis window").selectOption("168");
  await expect.poll(() => calls.some((call) => call.path === "/analysis?hours=168")).toBe(true);
});

test("agents can be assigned a compatible monitor and suspended with the administrator token", async ({ page }) => {
  const { calls } = await open(page);
  await page.getByLabel("Administrator token").fill("secret");
  await page.getByRole("button", { name: "Load agents" }).click();
  const agentCard = page.locator(".agent-card");
  for (const text of ["Lab agent", "linux · agent 1.0.0", "HTTP · TCP · credential v1", "No heartbeat received"]) await expect(agentCard).toContainText(text);
  const assign = page.getByLabel("Assign monitor to Lab agent");
  await expect(assign.locator("option")).toHaveText(["Choose monitor", "Web (HTTP)", "Database (TCP)"]);
  await assign.selectOption("db");
  await expect.poll(() => calls.find((call) => call.method === "PUT")).toMatchObject({ path: "/admin/agents/a1/monitors/db", authorization: "Bearer secret" });
  await agentCard.getByRole("button", { name: "Suspend" }).click();
  await expect.poll(() => calls.find((call) => call.path === "/admin/agents/a1")?.body).toEqual({ action: "suspend" });
});

test("live events refresh the monitor within the selected history window", async ({ page }) => {
  const { calls, send } = await open(page);
  await page.getByLabel("History window").selectOption("168");
  await expect(card(page, "Web")).toContainText("History · 7 days");
  await expect.poll(() => calls.filter((call) => call.path === "/monitors/web/history?hours=168").length).toBe(1);
  await expect(page.locator(".card")).toHaveCount(3);
  calls.length = 0;
  send({ type: "measurement.completed", payload: { monitorId: "web" } });
  await expect.poll(() => calls.map((call) => call.path).sort()).toEqual(["/monitors/web", "/monitors/web/history?hours=168"]);
});
