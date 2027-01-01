import { expect, test } from "@playwright/test";

test("sends security headers on pages and the API", async ({ request }) => {
  for (const path of ["/", "/api/health"]) {
    const res = await request.get(path);
    const h = res.headers();
    expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], path).toContain("object-src 'none'");
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(h["x-powered-by"], path).toBeUndefined();
  }
});

test("the API rejects methods other than POST and does not leak internals on bad input", async ({
  request,
}) => {
  expect((await request.get("/api/check")).status()).toBe(405);
  const res = await request.post("/api/check", {
    data: "{bad",
    headers: { "content-type": "application/json" },
  });
  expect(res.status()).toBe(400);
  const text = await res.text();
  expect(text).toContain("INVALID_INPUT");
  expect(text).not.toMatch(/at \w+ \(|node_modules|SyntaxError/);
});
