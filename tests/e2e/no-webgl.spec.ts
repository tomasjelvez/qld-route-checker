import { expect, test } from "@playwright/test";

// Regression: without WebGL, MapLibre threw during start-up and the whole page failed to load.
test("without WebGL the results still work and the map explains it is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    // @ts-expect-error -- narrowing the overloads is not useful for this stub
    HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: unknown[]) {
      if (/webgl/i.test(String(type))) return null;
      // @ts-expect-error -- pass through to the real implementation
      return original.call(this, type, ...rest);
    };
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto("/");
  await expect(page.locator(".summary .status-badge")).toHaveText(/Conflict/);
  await expect(page.getByRole("region", { name: /^Evidence for/ })).toBeVisible();
  await expect(page.getByText(/map cannot be shown/i)).toBeVisible();
  // The rest of the app keeps working.
  await page.getByLabel(/Height/).fill("3.0");
  await page.getByRole("button", { name: "Check route" }).click();
  await expect(page.locator(".summary .status-badge")).not.toHaveText(/Conflict/);
  expect(pageErrors).toEqual([]);
});
