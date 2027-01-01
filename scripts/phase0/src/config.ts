import { fileURLToPath } from "node:url";
import path from "node:path";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const SAMPLES_DIR = path.join(REPO_ROOT, "data/phase0/samples");
export const OUTPUT_DIR = path.join(REPO_ROOT, "data/phase0/output");

export const USER_AGENT = "qld-route-checker-phase0/0.1 (data research spike)";

// Demo area from the plan (section 7.5).
export const DEMO_BBOX = { west: 152.9, south: -28.2, east: 153.6, north: -27.3 } as const;

export const TMR_SERVICE =
  "https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Transportation/StateRoadInformation/MapServer";
export const TMR_LAYERS = [21, 22, 23, 24] as const;
export const TMR_PAGE_SIZE = 2000;

export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
// Radius around each structure's reference point used to collect OSM context.
export const OSM_CONTEXT_RADIUS_M = 60;

export const VALHALLA_URL = "https://valhalla1.openstreetmap.de/route";

export const BCC_EXPORT =
  "https://data.brisbane.qld.gov.au/api/explore/v2.1/catalog/datasets/road-restrictions/exports/geojson";

// Matching parameters under test in Phase 0 (plan section 5.5).
export const CANDIDATE_BUFFER_M = 15;
export const REVIEW_MARGIN_MM = 200;

export type RouteRequest = {
  id: string;
  description: string;
  costing: "truck" | "auto";
  // [lon, lat] or [lon, lat, "through"] for an intermediate point the route must pass.
  locations: ([number, number] | [number, number, "through"])[];
  vehicle?: { height: number; width: number; length: number; weight: number };
};

const DEMO_TRUCK = { height: 4.3, width: 2.5, length: 26, weight: 60 };

// Routes requested from Valhalla. Keep this list short: the public server allows 1 request/second.
export const ROUTES: RouteRequest[] = [
  {
    id: "gc-port-truck",
    description: "Southport (Gold Coast) to Port of Brisbane, truck profile",
    costing: "truck",
    locations: [[153.4, -28.0], [153.17, -27.38]],
    vehicle: DEMO_TRUCK,
  },
  {
    id: "gc-port-auto",
    description: "Southport (Gold Coast) to Port of Brisbane, car profile",
    costing: "auto",
    locations: [[153.4, -28.0], [153.17, -27.38]],
  },
  // Short probe routes. Endpoints extend a real OSM way 300 m each side so the route
  // passes a specific structure; the OSM way id is noted for each.
  {
    id: "logan-pachwy-auto",
    description: "Pacific Highway (local road) under the Logan River bridges, car profile (OSM way 156923204)",
    costing: "auto",
    locations: [[153.19829, -27.69615], [153.19103, -27.69388]],
  },
  {
    id: "logan-pachwy-truck",
    description: "Same endpoints as logan-pachwy-auto, truck profile",
    costing: "truck",
    locations: [[153.19829, -27.69615], [153.19103, -27.69388]],
    vehicle: DEMO_TRUCK,
  },
  {
    id: "br402-link-truck",
    description: "Motorway link under Br402 Sandgate Rd / East-West Arterial (OSM way 29101327), truck profile",
    costing: "truck",
    locations: [[153.05631, -27.4116], [153.06255, -27.41026]],
    vehicle: DEMO_TRUCK,
  },
  {
    id: "airportlink-auto",
    description: "Airport Link tunnel under Br402 Sandgate Rd / East-West Arterial (OSM way 306317208), car profile",
    costing: "auto",
    locations: [[153.0635, -27.41138], [153.059203, -27.411028, "through"], [153.05493, -27.41068]],
  },
  {
    id: "gchwy-underpass-auto",
    description: "Motorway link under the Pacific Hwy/Gold Coast Hwy Underpass (OSM way 1168248573), car profile",
    costing: "auto",
    locations: [[153.33049, -27.92258], [153.332779, -27.925708, "through"], [153.33506, -27.92882]],
  },
  {
    id: "oldnorthern-truck",
    description: "Road under Old Northern Road Roundabout Overpass, no clearance data (OSM way 10684544), truck profile",
    costing: "truck",
    locations: [[152.98815, -27.38629], [152.98158, -27.3859]],
    vehicle: DEMO_TRUCK,
  },
  {
    id: "darra-warrender-truck",
    description: "Warrender Street under Darra Rail, no clearance data (OSM way 343587108), truck profile",
    costing: "truck",
    locations: [[152.94828, -27.56903], [152.93973, -27.57149]],
    vehicle: DEMO_TRUCK,
  },
  {
    id: "witton-auto",
    description: "Witton Road under the Centenary Motorway (OSM way 981493932), car profile",
    costing: "auto",
    locations: [[152.95967, -27.50596], [152.96632, -27.50703]],
  },
  {
    id: "paradise-truck",
    description: "Paradise Road under the Pacific Motorway (OSM way 24429589), truck profile",
    costing: "truck",
    locations: [[153.13534, -27.64054], [153.14041, -27.63545]],
    vehicle: DEMO_TRUCK,
  },
];
