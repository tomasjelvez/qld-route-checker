import { expect, test, type Page } from "@playwright/test";
import { SCENARIOS } from "../../src/routing/scenarios.ts";

const FORBIDDEN = /\b(safe|legal|approved|compliant|verified)\b/i;
const mapEl = (page: Page) => page.locator(".map[data-view]");

// The map writes its visible bounds ("west,south,east,north") and route count on its container.
async function viewBounds(page: Page) {
  const view = (await mapEl(page).getAttribute("data-view"))!.split(",").map(Number);
  return { w: view[0]!, s: view[1]!, e: view[2]!, n: view[3]! };
}
function expectInside(coords: [number, number][], b: Awaited<ReturnType<typeof viewBounds>>) {
  for (const [lon, lat] of coords) {
    expect(lon).toBeGreaterThanOrEqual(b.w);
    expect(lon).toBeLessThanOrEqual(b.e);
    expect(lat).toBeGreaterThanOrEqual(b.s);
    expect(lat).toBeLessThanOrEqual(b.n);
  }
}

test("shows the whole route on load and after each check", async ({ page }) => {
  await page.goto("/");
  await expect(mapEl(page)).toHaveAttribute("data-route-count", "1");
  expectInside(SCENARIOS.find((s) => s.id === "logan-river-car")!.coordinates, await viewBounds(page));

  await page.getByLabel("Scenario", { exact: true }).selectOption("gold-coast-port-truck");
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(page.getByText(/Saved route \(truck profile\)/)).toBeVisible();
  await expect
    .poll(async () => {
      const b = await viewBounds(page);
      return b.n - b.s;
    })
    .toBeGreaterThan(0.5);
  expectInside(SCENARIOS.find((s) => s.id === "gold-coast-port-truck")!.coordinates, await viewBounds(page));
});

test("moves to the result after Check route", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("button", { name: "Check route" }).scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Check route" }).click();
  const heading = page.getByRole("heading", { name: "Result", level: 2 });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test("draws the car and truck routes together when comparing", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Scenario", { exact: true }).selectOption("compare-logan");
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(page.getByRole("group", { name: "Car and truck routes compared" })).toBeVisible();
  await expect(mapEl(page)).toHaveAttribute("data-route-count", "2");
  const b = await viewBounds(page);
  expectInside(SCENARIOS.find((s) => s.id === "logan-river-car")!.coordinates, b);
  expectInside(SCENARIOS.find((s) => s.id === "logan-river-truck")!.coordinates, b);
  await expect(page.getByText(/Both routes are drawn/)).toBeVisible();
});

test("groups findings with no known conflict under one collapsed entry", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Scenario", { exact: true }).selectOption("gold-coast-port-truck");
  await page.getByRole("button", { name: "Check route" }).click();
  const group = page.locator("details.nkc-group");
  await expect(group.locator("summary")).toHaveText(/28 structures with no known conflict/);
  await expect(group).not.toHaveAttribute("open", "");
  // Only findings that need attention are listed at the top level.
  const topLevel = page.locator(".results > ol.findings > li > .finding");
  await expect(topLevel).toHaveCount(7);
  await expect(topLevel.filter({ hasText: "No known conflict" })).toHaveCount(0);
  await group.locator("summary").click();
  await expect(group.locator(".finding")).toHaveCount(28);
});

test("lists each source once in the evidence", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Scenario", { exact: true }).selectOption("logan-river-car");
  await page.getByRole("button", { name: "Check route" }).click();
  await page.getByRole("button", { name: /Logan River \(Southbound\)/ }).click();
  const links = page.getByRole("region", { name: /^Evidence for/ }).locator(".sources a");
  const hrefs = await links.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  expect(hrefs.length).toBeGreaterThan(1);
  expect(new Set(hrefs).size).toBe(hrefs.length);
  await expect(page.getByRole("region", { name: /^Evidence for/ })).toContainText(
    "maxheight=3.6, maxheight:physical=3.6",
  );
});

test("shows the author, the GitHub repository and a How it works page", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator(".site-footer");
  await expect(footer).toContainText("Tomás Jélvez");
  await expect(footer.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/tomasjelvez/qld-route-checker",
  );
  await footer.getByRole("link", { name: "How it works" }).click();
  await expect(page).toHaveURL(/\/how-it-works$/);
  await expect(page.getByRole("heading", { level: 1, name: "How it works" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Demo only.");
  const text = await page.locator("main").innerText();
  expect(text.split("\n").filter((l) => FORBIDDEN.test(l) && !/not checked/i.test(l))).toEqual([]);
  await page.getByRole("link", { name: /Back to the checker/ }).click();
  await expect(page.locator(".summary .status-badge")).toBeVisible();
});
