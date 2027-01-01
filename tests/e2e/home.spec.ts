import { expect, test } from "@playwright/test";

test("home page loads and always shows the demo notice", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (msg) => msg.type() === "error" && errors.push(msg.text()));

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "QLD Route Checker" })).toBeVisible();
  const notice = page.getByRole("note");
  await expect(notice).toHaveText(
    /Demo only\. Not for real navigation\. Always follow road signs, permits and NHVR requirements\./,
  );
  await expect(notice).toBeInViewport();

  await page.mouse.wheel(0, 2000);
  await expect(notice).toBeInViewport();
  expect(errors).toEqual([]);
});
