// Post-deployment checks against a running instance (plan Phase 6).
// Usage: pnpm test:smoke https://your-deployment.example
import { readFileSync } from "node:fs";
import path from "node:path";
import { checkResponseSchema } from "../src/api/schema.ts";
import { decodePolyline } from "../src/routing/polyline.ts";

const base = (process.argv[2] ?? "").replace(/\/$/, "");
if (!/^https?:\/\//.test(base)) {
  console.error("Usage: pnpm test:smoke <base URL>");
  process.exit(2);
}
const vehicle = { heightM: 4.3, widthM: 2.5, lengthM: 26, massT: 60 };
let failed = 0;

async function step(name: string, fn: () => Promise<string>) {
  try {
    console.log(`ok    ${name}: ${await fn()}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function check(route: unknown) {
  const res = await fetch(`${base}/api/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ route, vehicle }),
  });
  const json: unknown = await res.json();
  if (res.status !== 200) throw new Error(`HTTP ${res.status} ${JSON.stringify(json)}`);
  const body = checkResponseSchema.parse(json);
  return `${body.overallStatus}, ${body.findings.length} findings, provider ${body.route.provider}`;
}

await step("health", async () => {
  const res = await fetch(`${base}/api/health`);
  const body = await res.text();
  if (res.status !== 200) throw new Error(`HTTP ${res.status} ${body}`);
  return body;
});
await step("home page", async () => {
  const res = await fetch(base);
  const html = await res.text();
  if (res.status !== 200 || !html.includes("Demo only. Not for real navigation."))
    throw new Error(`HTTP ${res.status}`);
  return "demo notice present";
});
for (const id of ["logan-river-car", "logan-river-truck", "gold-coast-port-truck"]) {
  await step(`scenario ${id}`, () => check({ type: "scenario", id }));
}
await step("new route (live routing)", () =>
  check({
    type: "points",
    origin: [153.19829, -27.69615],
    destination: [153.19103, -27.69388],
    profile: "truck",
  }),
);
await step("GeoJSON route", () => {
  const saved = JSON.parse(
    readFileSync(
      path.resolve(import.meta.dirname, "../data/phase0/samples/valhalla-witton-auto.json"),
      "utf8",
    ),
  );
  return check({
    type: "geojson",
    geometry: { type: "LineString", coordinates: decodePolyline(saved.trip.legs[0].shape) },
  });
});

console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exitCode = failed ? 1 : 0;
