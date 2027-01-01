# QLD Route Checker

Checks a route and a vehicle's dimensions against Queensland open data. For every finding it
shows what could be checked, what could not, and the source.

> **Demo only. Not for real navigation. Always follow road signs, permits and NHVR requirements.**

**Status:** working demo, not deployed yet. It opens with a real scenario already checked.

## Limitations

- Only height is checked against official data (TMR structure clearances). Weight will be checked
  with OpenStreetMap, which has partial coverage.
- Width, length, legal access (NHVR networks, notices and permits), traffic and closures are **not
  checked**.
- The official data covers structures managed by Transport and Main Roads only. Other structures
  are reported as "no data" where OpenStreetMap maps them, and missed where it does not.
- The best possible result is "No known conflict in the data we loaded". It is not a statement
  that a route is suitable.
- Demo area only: roughly the Gold Coast – Port of Brisbane corridor.

See [`docs/data-findings.md`](docs/data-findings.md) for what the data does and does not contain.

## Run it locally

You need Node.js 24 or later (see `.nvmrc`), [pnpm 12](https://pnpm.io/installation) and Docker.

```sh
git clone <this repository> qld-route-checker
cd qld-route-checker
pnpm install
cp .env.example .env
pnpm db:up                 # starts PostGIS on localhost:54329
pnpm db:migrate
pnpm ingest                # downloads TMR and OpenStreetMap data for the demo area (about 20 s)
                           # (or `pnpm db:seed-samples` to load the saved samples without internet)
pnpm dev                   # http://localhost:3000
```

Check the health endpoint at <http://localhost:3000/api/health>. It returns `200` when the app,
the database and PostGIS all work, and `503` otherwise.

On Apple Silicon, the official PostGIS image runs through emulation, so the first start takes
longer.

`pnpm ingest` prints a report per source: the service count, downloaded, loaded and rejected
records, values that could not be used, and whether the reference structures are present. The full
report, including every rejected record, is stored in the `ingest_run` table. If any download or
check fails, nothing is loaded and the previous data stays active.

## API

`POST /api/check` checks a route and a vehicle. The route can come from two points (routed with
Valhalla), an uploaded GeoJSON `LineString` (at most 1 MB and 20,000 points), or a saved scenario.

```json
{
  "route": {
    "type": "points",
    "origin": [153.4, -28.0],
    "destination": [153.17, -27.38],
    "profile": "truck"
  },
  "vehicle": { "heightM": 4.3, "widthM": 2.5, "lengthM": 26, "massT": 60 }
}
```

Other route forms:

- `{ "type": "geojson", "geometry": { "type": "LineString", "coordinates": [[lon, lat], ...] } }`
- `{ "type": "scenario", "id": "logan-river-car" }`, or `logan-river-truck` or `gold-coast-port-truck`.

Coordinates are always `[longitude, latitude]`. The response gives:

- the overall status
- 500 m segments
- every finding, with its reason and source
- excluded structures, with the reason they were excluded
- `coverage` (what was and was not checked), the disclaimer, notices and attribution

The Zod schema in `src/api/schema.ts` is the contract.

Saved scenarios never call the routing service, so they keep working when it is down. Each one
shows the date its route was saved.

Errors always have the form `{ "error": { "code", "message" } }`, and messages never include
internal details:

| Code                  | HTTP | Meaning                                                            |
| --------------------- | ---- | ------------------------------------------------------------------ |
| `INVALID_INPUT`       | 400  | The request is malformed or out of range (413 if larger than 1 MB) |
| `OUT_OF_AREA`         | 422  | Part of the route is outside the area with loaded data             |
| `ROUTE_NOT_FOUND`     | 422  | The routing engine found no route between the points               |
| `ROUTING_UNAVAILABLE` | 503  | The routing engine failed, timed out (10 s) or is busy             |
| `DATA_UNAVAILABLE`    | 503  | The database or the reference data is not available                |
| `RATE_LIMITED`        | 429  | Too many requests from this client (30 per minute)                 |

Requests to the public Valhalla server are cached for 24 hours. They are also spaced at least 1
second apart across all server instances, using a row in PostgreSQL. CI never calls the public
server; `pnpm test:valhalla-live` runs a manual check against it.

## Checks

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test                  # unit + integration; needs the database from `pnpm db:up`
pnpm build
pnpm exec playwright install chromium
pnpm db:seed-samples       # e2e tests expect the saved samples in the database
CI=1 pnpm test:e2e         # runs against the production build; Valhalla is deliberately unreachable
```

## Data and attribution

- © State of Queensland (Transport and Main Roads), CC BY 3.0 AU
- © OpenStreetMap contributors, ODbL 1.0
- © Brisbane City Council, CC BY 4.0
