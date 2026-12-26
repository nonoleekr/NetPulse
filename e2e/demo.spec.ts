import { expect, test, type Page } from "@playwright/test";

// The demo must work as a plain set of files, so any call to an API is a failure.
test.use({ baseURL: "http://127.0.0.1:5174" });

let apiCalls: string[] = [];
test.beforeEach(async ({ page }) => {
  apiCalls = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api")) apiCalls.push(request.url()); });
  page.on("websocket", (socket) => { if (new URL(socket.url()).pathname === "/ws") apiCalls.push(socket.url()); });
  await page.goto("/");
});
test.afterEach(() => { expect(apiCalls).toEqual([]); });

const card = (page: Page, name: string) => page.locator(".card").filter({ has: page.getByRole("heading", { name }) });

test("says the data is made up and shows monitors in different states", async ({ page }) => {
  await expect(page.getByRole("note")).toContainText("made up");
  await expect(page.getByRole("note")).toContainText("No real checks run");
  await expect(card(page, "Shop website")).toContainText("Up");
  await expect(card(page, "Payments API")).toContainText("Down since");
  await expect(card(page, "Old blog")).toContainText("Paused");
  await expect(card(page, "Shop website").locator(".history-point")).toHaveCount(30);
});

for (const [device, viewport] of [["desktop", { width: 1280, height: 720 }], ["phone", { width: 375, height: 812 }]] as const) {
  test(`shows a monitor on the first screen of a ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await expect(page.locator(".card .card-top").first()).toBeInViewport({ ratio: 1 });
  });
}

test("runs the real analysis rules on the sample data", async ({ page }) => {
  const analysis = page.locator("section.analysis");
  await expect(analysis).toContainText("1 monitor has a serious problem.");
  await expect(analysis).toContainText("Down again");
  await expect(analysis).toContainText("Slower than usual");
});

test("keeps updating without a server", async ({ page }) => {
  await expect(page.getByText("Simulated updates")).toBeVisible();
  const checked = card(page, "Shop website").getByText(/^Checked /);
  const before = await checked.textContent();
  await expect(checked).not.toHaveText(before!, { timeout: 15_000 });
});

test("lets a visitor add, pause and delete a monitor", async ({ page }) => {
  await page.getByLabel("Monitor name").fill("My site");
  await page.getByRole("button", { name: "Start monitoring" }).click();
  await expect(card(page, "My site")).toContainText("Up");
  await expect(card(page, "My site")).toBeInViewport({ ratio: 1 });
  await expect(card(page, "My site")).toBeFocused();
  await expect(card(page, "My site").locator(".history-point").first()).toBeVisible();
  await card(page, "My site").getByRole("button", { name: "Pause" }).click();
  await expect(card(page, "My site")).toContainText("Paused");
  page.once("dialog", (dialog) => dialog.accept());
  await card(page, "My site").getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "My site")).toHaveCount(0);
});

test("a diagnostic becomes evidence for the analysis", async ({ page }) => {
  await page.getByLabel("Diagnostic monitor").selectOption({ label: "Shop website" });
  await page.getByRole("button", { name: "Inspect TLS" }).click();
  await expect(page.locator(".diagnostic-result")).toContainText("(12 days)");
  await page.getByRole("button", { name: "Refresh analysis" }).click();
  await expect(page.locator("section.analysis")).toContainText("Security certificate expires soon");
});

test("one history window applies to every card", async ({ page }) => {
  await expect(page.locator(".card select")).toHaveCount(0);
  for (const label of ["1 hour", "7 days"]) {
    await page.getByLabel("History window").selectOption({ label });
    for (const name of ["Shop website", "Payments API"]) await expect(card(page, name)).toContainText(`History · ${label}`);
  }
});

test("a traced route lists each stop inside a visible box", async ({ page }) => {
  await page.getByLabel("Diagnostic monitor").selectOption({ label: "Shop website" });
  await page.getByRole("button", { name: "Trace route" }).click();
  const result = page.locator(".diagnostic-result");
  await expect(result.getByRole("listitem")).toHaveText(["192.0.2.1 · 2 ms", "198.51.100.7 · 7 ms", "203.0.113.20 · 12 ms", "192.0.2.10 · 17 ms"]);
  await expect(result).toHaveCSS("border-top-width", "1px");
});

test("keeps section notes and even diagnostic buttons on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByText("Updates every 5 seconds in this demo")).toBeVisible();
  const boxes = await Promise.all((await page.locator(".diagnostic-controls button").all()).map((button) => button.boundingBox()));
  expect(new Set(boxes.map((box) => Math.round(box!.width))).size).toBe(1);
  expect(new Set(boxes.map((box) => Math.round(box!.height))).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("leaves out agent management, which needs an administrator token", async ({ page }) => {
  await expect(card(page, "Shop website")).toBeVisible();
  await expect(page.getByLabel("Administrator token")).toHaveCount(0);
});
