// Downloads the real data samples used by the Phase 0 analysis and records a manifest.
// Run once; the analysis only reads the saved files so it is repeatable offline.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  BCC_EXPORT,
  DEMO_BBOX,
  OSM_CONTEXT_RADIUS_M,
  OVERPASS_URL,
  ROUTES,
  SAMPLES_DIR,
  TMR_LAYERS,
  TMR_PAGE_SIZE,
  TMR_SERVICE,
  USER_AGENT,
  VALHALLA_URL,
} from "./config.ts";

type ManifestEntry = {
  file: string;
  source: string;
  url: string;
  licence: string;
  fetchedAt: string;
  sha256: string;
  recordCount?: number;
  note?: string;
};

const manifest: ManifestEntry[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function http(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": USER_AGENT, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}: ${body.slice(0, 200)}`);
  return body;
}

async function save(file: string, body: string, entry: Omit<ManifestEntry, "file" | "sha256" | "fetchedAt">) {
  await writeFile(path.join(SAMPLES_DIR, file), body);
  manifest.push({
    file,
    fetchedAt: new Date().toISOString(),
    sha256: createHash("sha256").update(body).digest("hex"),
    ...entry,
  });
}

function tmrQueryUrl(layer: number, params: Record<string, string>): string {
  const envelope = JSON.stringify({
    xmin: DEMO_BBOX.west,
    ymin: DEMO_BBOX.south,
    xmax: DEMO_BBOX.east,
    ymax: DEMO_BBOX.north,
    spatialReference: { wkid: 4326 },
  });
  const q = new URLSearchParams({
    where: "1=1",
    geometry: envelope,
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    ...params,
  });
  return `${TMR_SERVICE}/${layer}/query?${q}`;
}

async function fetchTmr() {
  for (const layer of TMR_LAYERS) {
    const meta = await http(`${TMR_SERVICE}/${layer}?f=json`);
    await save(`tmr-layer-${layer}-meta.json`, meta, {
      source: "TMR StateRoadInformation MapServer",
      url: `${TMR_SERVICE}/${layer}?f=json`,
      licence: "CC BY 3.0 AU",
    });

    const itemUrl = `${TMR_SERVICE}/${layer}/iteminfo?f=pjson`;
    await save(`tmr-layer-${layer}-iteminfo.json`, await http(itemUrl), {
      source: "TMR StateRoadInformation MapServer (item info)",
      url: itemUrl,
      licence: "CC BY 3.0 AU",
    });

    const countUrl = tmrQueryUrl(layer, { returnCountOnly: "true", f: "json" });
    const expected = (JSON.parse(await http(countUrl)) as { count: number }).count;

    const features: unknown[] = [];
    for (let offset = 0; ; offset += TMR_PAGE_SIZE) {
      const url = tmrQueryUrl(layer, {
        outFields: "*",
        outSR: "4326",
        orderByFields: "objectid",
        resultOffset: String(offset),
        resultRecordCount: String(TMR_PAGE_SIZE),
        f: "geojson",
      });
      const page = JSON.parse(await http(url)) as { features: unknown[]; exceededTransferLimit?: boolean };
      features.push(...page.features);
      if (!page.exceededTransferLimit && page.features.length < TMR_PAGE_SIZE) break;
    }
    if (features.length !== expected) {
      throw new Error(`Layer ${layer}: downloaded ${features.length} features but service count is ${expected}`);
    }
    await save(
      `tmr-layer-${layer}.geojson`,
      JSON.stringify({ type: "FeatureCollection", features }, null, 1),
      {
        source: "TMR StateRoadInformation MapServer",
        url: tmrQueryUrl(layer, { outFields: "*", outSR: "4326", f: "geojson" }),
        licence: "CC BY 3.0 AU",
        recordCount: features.length,
        note: `returnCountOnly=${expected}`,
      },
    );
  }
}

async function fetchQspatialMetadata() {
  const url =
    "http://qldspatial.information.qld.gov.au/catalogueadmin/rest/document?id=%7B04978DDB-751B-4BF5-ADA4-EC69063BA631%7D";
  await save("tmr-qspatial-metadata.xml", await http(url), {
    source: "Queensland Spatial Catalogue metadata record",
    url,
    licence: "metadata",
  });
}

async function fetchCkan() {
  for (const id of ["structure-clearances-queensland", "road-restrictions"]) {
    const url = `https://www.data.qld.gov.au/api/3/action/package_show?id=${id}`;
    await save(`ckan-${id}.json`, await http(url), {
      source: "Queensland Government open data portal (CKAN)",
      url,
      licence: "metadata",
    });
  }
}

async function fetchOsmContext() {
  const files = TMR_LAYERS.map((l) => `tmr-layer-${l}.geojson`);
  const points: [number, number][] = [];
  for (const f of files) {
    const fc = JSON.parse(await readFile(path.join(SAMPLES_DIR, f), "utf8")) as {
      features: { properties: { latitude: number; longitude: number } }[];
    };
    for (const feat of fc.features) points.push([feat.properties.latitude, feat.properties.longitude]);
  }
  const r = OSM_CONTEXT_RADIUS_M;
  const stmts = points
    .map(([lat, lon]) => `way(around:${r},${lat},${lon})[highway];way(around:${r},${lat},${lon})[railway];`)
    .join("");
  const query = `[out:json][timeout:180];(${stmts});out tags geom;`;
  const body = await http(
    OVERPASS_URL,
    { method: "POST", body: new URLSearchParams({ data: query }) },
    200_000,
  );
  await save("osm-structure-context.json", body, {
    source: "OpenStreetMap via Overpass API",
    url: OVERPASS_URL,
    licence: "ODbL 1.0 (© OpenStreetMap contributors)",
    recordCount: (JSON.parse(body) as { elements: unknown[] }).elements.length,
    note: `highway and railway ways within ${r} m of each TMR structure reference point`,
  });

  await sleep(2000);
  const { south, west, north, east } = DEMO_BBOX;
  const bbox = `${south},${west},${north},${east}`;
  const countQuery =
    `[out:json][timeout:120];` +
    `way[highway][maxheight](${bbox});out count;` +
    `way[highway]["maxheight:physical"](${bbox});out count;` +
    `way[highway][maxweight](${bbox});out count;` +
    `node[maxheight](${bbox});out count;` +
    `way[highway][bridge](${bbox});out count;`;
  const counts = await http(
    OVERPASS_URL,
    { method: "POST", body: new URLSearchParams({ data: countQuery }) },
    150_000,
  );
  await save("osm-tag-counts.json", counts, {
    source: "OpenStreetMap via Overpass API",
    url: OVERPASS_URL,
    licence: "ODbL 1.0 (© OpenStreetMap contributors)",
    note: "counts in order: way maxheight, way maxheight:physical, way maxweight, node maxheight, way bridge",
  });
}

async function fetchRoutes() {
  for (const route of ROUTES) {
    const body = {
      locations: route.locations.map(([lon, lat, type]) => ({ lon, lat, ...(type ? { type } : {}) })),
      costing: route.costing,
      ...(route.vehicle ? { costing_options: { truck: route.vehicle } } : {}),
      directions_options: { units: "kilometers" },
    };
    const res = await http(VALHALLA_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    await save(`valhalla-${route.id}.json`, res, {
      source: "Valhalla public server (FOSSGIS), OpenStreetMap data",
      url: VALHALLA_URL,
      licence: "ODbL 1.0 (route derived from OpenStreetMap)",
      note: `${route.description}; request=${JSON.stringify(body)}`,
    });
    await sleep(1500); // public server policy: max 1 request/second
  }
}

// All OSM bridges (roads, paths, railways) in the demo area: used to find structures with no TMR record.
async function fetchOsmBridges() {
  const { south, west, north, east } = DEMO_BBOX;
  const bbox = `${south},${west},${north},${east}`;
  const query =
    `[out:json][timeout:180];` +
    `(way[highway][bridge][bridge!=no](${bbox});way[railway][bridge][bridge!=no](${bbox}););out tags geom;`;
  const body = await http(OVERPASS_URL, { method: "POST", body: new URLSearchParams({ data: query }) }, 200_000);
  await save("osm-bridges-demo-area.json", body, {
    source: "OpenStreetMap via Overpass API",
    url: OVERPASS_URL,
    licence: "ODbL 1.0 (© OpenStreetMap contributors)",
    recordCount: (JSON.parse(body) as { elements: unknown[] }).elements.length,
    note: "highway and railway ways tagged bridge (not bridge=no) in the demo area",
  });
}

async function fetchBcc() {
  const body = await http(BCC_EXPORT);
  await save("bcc-road-height-restrictions.geojson", body, {
    source: "Brisbane City Council open data (Opendatasoft export API)",
    url: BCC_EXPORT,
    licence: "CC BY 4.0",
    recordCount: (JSON.parse(body) as { features: unknown[] }).features.length,
  });
}

const only = process.argv[2];
await mkdir(SAMPLES_DIR, { recursive: true });
const steps: Record<string, () => Promise<void>> = {
  tmr: fetchTmr,
  ckan: fetchCkan,
  qspatial: fetchQspatialMetadata,
  osm: fetchOsmContext,
  routes: fetchRoutes,
  osmbridges: fetchOsmBridges,
  bcc: fetchBcc,
};
for (const [name, step] of Object.entries(steps)) {
  if (only && only !== name) continue;
  console.log(`fetching ${name}...`);
  await step();
}

const manifestPath = path.join(SAMPLES_DIR, "manifest.json");
let previous: ManifestEntry[] = [];
try {
  previous = JSON.parse(await readFile(manifestPath, "utf8")) as ManifestEntry[];
} catch {
  // first run
}
const merged = [...previous.filter((p) => !manifest.some((m) => m.file === p.file)), ...manifest];
merged.sort((a, b) => a.file.localeCompare(b.file));
await writeFile(manifestPath, JSON.stringify(merged, null, 2) + "\n");
console.log(`saved ${manifest.length} files to ${SAMPLES_DIR}`);
