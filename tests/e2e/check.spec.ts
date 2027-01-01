import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { decodePolyline } from "../../src/routing/polyline.ts";

// The database must hold the saved samples (`pnpm db:seed-samples`). Valhalla is unreachable on
// purpose (see playwright.config.ts), so these tests also cover "routing down".

const FORBIDDEN = /\b(safe|legal|approved|compliant|verified)\b/i;

function collectConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

const overall = (page: Page) => page.locator(".summary .status-badge");
const evidence = (page: Page) => page.getByRole("region", { name: /^Evidence for/ });

test("opens with a real scenario already checked and a conflict explained, without clicking", async ({
  page,
}) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/");
  await expect(overall(page)).toHaveText(/Conflict/);
  await expect(page.getByText("The vehicle does not fit, or is over a recorded limit.")).toBeVisible();
  const panel = evidence(page);
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Logan River");
  await expect(panel).toContainText("Does not fit: 3.6 m clearance, vehicle 4.3 m");
  await expect(panel.getByRole("link", { name: /Structure clearances - Queensland/ })).toHaveAttribute(
    "href",
    /MapServer\/21\/query/,
  );
  await expect(panel).toContainText("Downloaded:");

  // Opening another finding shows its own evidence.
  await page.getByRole("button", { name: /Logan River \(Northbound\)/ }).click();
  await expect(evidence(page)).toContainText("Logan River (Northbound)");
  await page.waitForTimeout(1000);
  expect(errors).toEqual([]);
});

test("changing the vehicle height updates the result", async ({ page }) => {
  await page.goto("/");
  await expect(overall(page)).toHaveText(/Conflict/);
  await page.getByLabel(/Height/).fill("3.0");
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(overall(page)).not.toHaveText(/Conflict/);
  await expect(page.locator(".results")).not.toContainText("Does not fit");
  await page.getByLabel(/Height/).fill("4.3");
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(overall(page)).toHaveText(/Conflict/);
});

test("uploads a valid GeoJSON route and rejects an invalid one", async ({ page }, testInfo) => {
  const saved = JSON.parse(readFileSync("data/phase0/samples/valhalla-witton-auto.json", "utf8"));
  const valid = path.join(testInfo.outputDir, "witton.geojson");
  const invalid = path.join(testInfo.outputDir, "point.geojson");
  mkdirSync(testInfo.outputDir, { recursive: true });
  writeFileSync(
    valid,
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: decodePolyline(saved.trip.legs[0].shape) },
        },
      ],
    }),
  );
  writeFileSync(
    invalid,
    JSON.stringify({
      type: "Feature",
      properties: {},
      geometry: { type: "Point", coordinates: [153, -27.5] },
    }),
  );

  await page.goto("/");
  await page.getByLabel("Upload GeoJSON").check();
  const file = page.getByLabel(/GeoJSON file with one LineString/);
  await expect(file).toBeVisible();

  await file.setInputFiles(invalid);
  await expect(page.locator(".field-error[role=alert]")).toContainText("exactly one LineString");

  await file.setInputFiles(valid);
  await expect(page.getByText(/Loaded witton\.geojson/)).toBeVisible();
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(page.getByText("Uploaded GeoJSON route", { exact: false })).toBeVisible();
  await expect(overall(page)).toHaveText(/Conflict/);
  await expect(page.locator(".results")).toContainText("Witton Road");
});

test("explains when the routing engine is down and offers the saved scenarios", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Pick on the map").check();
  const map = page.locator(".maplibregl-canvas");
  await expect(map).toBeVisible();
  const box = (await map.boundingBox())!;
  await page.getByRole("button", { name: "Set origin" }).click();
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
  await expect(page.getByText("Origin and destination set.")).toBeVisible();
  await page.getByRole("button", { name: "Check route" }).click();

  const alert = page.locator(".error[role=alert]");
  await expect(alert).toContainText("The routing service is not responding right now");
  await alert.getByRole("button", { name: /Use “Gold Coast to Port of Brisbane”/ }).click();
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(page.getByText(/Saved route \(truck profile\), saved/)).toBeVisible();
  await expect(overall(page)).toBeVisible();
});

test("compares the car and truck routes for the same trip", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("Scenario", { exact: true })
    .selectOption({ label: "Compare car and truck routes (Logan River)" });
  await page.getByRole("button", { name: "Check route" }).click();
  const compare = page.getByRole("group", { name: "Car and truck routes compared" });
  await expect(compare.getByRole("button", { name: /Car route/ })).toContainText("Conflict");
  await compare.getByRole("button", { name: /Truck route/ }).click();
  await expect(compare.getByRole("button", { name: /Truck route/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Saved route \(truck profile\)/)).toBeVisible();
});

test("the whole flow works with the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(overall(page)).toHaveText(/Conflict/);
  const scenario = page.getByLabel("Scenario", { exact: true });
  await scenario.focus();
  await page.keyboard.type("Compare"); // type-ahead selects the car/truck comparison
  await expect(scenario).toHaveValue("compare-logan");
  // Tab forward to the check button and press it.
  for (
    let i = 0;
    i < 12 &&
    !(await page.getByRole("button", { name: "Check route" }).evaluate((b) => b === document.activeElement));
    i++
  ) {
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Car and truck routes compared" })).toBeVisible();
  // Reach a finding with Tab and open its evidence with Enter.
  const second = page.locator(".finding").nth(1);
  await second.focus();
  await page.keyboard.press("Enter");
  await expect(second).toHaveAttribute("aria-current", "true");
  await expect(evidence(page)).toBeVisible();
});

test("has no critical or serious accessibility violations", async ({ page }) => {
  await page.goto("/");
  await expect(evidence(page)).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const bad = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});

test("result texts never call a route safe, legal, approved, compliant or verified", async ({ page }) => {
  // Opens every finding of three scenarios (about 45), so it needs more than the default 30 s on slow CI.
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(overall(page)).toBeVisible();
  for (const id of ["logan-river-car", "logan-river-truck", "gold-coast-port-truck"]) {
    await page.getByLabel("Scenario", { exact: true }).selectOption(id);
    await page.getByRole("button", { name: "Check route" }).click();
    await expect(page.locator(".results")).toBeVisible();
    // The demo notice and "What we did not check" are allowed to name these words.
    const text = await page.locator(".results").innerText();
    const bad = text.split("\n").filter((line) => FORBIDDEN.test(line) && !/are not checked/.test(line));
    expect(bad, id).toEqual([]);
    // Open the group of findings with no known conflict so every finding can be checked.
    for (const summary of await page.locator("details.nkc-group:not([open]) > summary").all())
      await summary.click();
    for (const f of await page.locator(".finding").all()) {
      await f.click();
      const ev = await evidence(page).innerText();
      expect(
        ev.split("\n").filter((l) => FORBIDDEN.test(l)),
        id,
      ).toEqual([]);
    }
  }
});

for (const width of [375, 1440]) {
  test(`fits ${width} px without horizontal scrolling and keeps the notice and attribution visible`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    const errors = collectConsoleErrors(page);
    await page.goto("/");
    await expect(overall(page)).toBeVisible();
    const [scrollWidth, innerWidth] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth,
    ]);
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
    await expect(page.getByRole("note")).toBeInViewport();
    await expect(page.locator(".site-footer")).toBeInViewport();
    await expect(page.locator(".site-footer")).toContainText("Transport and Main Roads");
    await page.mouse.wheel(0, 3000);
    await expect(page.getByRole("note")).toBeInViewport();
    await expect(page.locator(".site-footer")).toBeInViewport();
    await page.waitForTimeout(1000);
    expect(errors).toEqual([]);
  });
}
