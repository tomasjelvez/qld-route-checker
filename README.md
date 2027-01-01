# QLD Route Checker

Checks a route and a vehicle's dimensions against Queensland open data. For every finding it shows
what could be checked, what could not, and the source.

> **Demo only. Not for real navigation. Always follow road signs, permits and NHVR requirements.**

**Live demo:** the link will be added after deployment.

![The demo showing a car route under the Logan River bridges, with a height conflict explained](docs/images/screenshot.png)

## The problem

A heavy-vehicle route planner can find a route. It is much harder to show why that route is
acceptable for a given vehicle, or where the data runs out. This demo is a verification layer
that works with any routing provider. It checks a route against official data and reports, for
each structure:

- what it found;
- the value it used, and its source, record date and download date;
- how the route relates to the structure (under it, over it, beside it, or unclear);
- where the data has gaps.

It never reports a route as cleared. The best result is "No known conflict in the data we
loaded".

## What it checks

| Check                           | Data                                                                                        | Coverage                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Height                          | TMR _Structure clearances - Queensland_ (official), compared with OpenStreetMap `maxheight` | Official data with gaps                       |
| Weight                          | OpenStreetMap `maxweight`                                                                   | Partial                                       |
| Width, length                   | —                                                                                           | Not checked (sent to the routing engine only) |
| Legal access, traffic, closures | —                                                                                           | Not checked                                   |

## How it decides

- **Statuses:**
  - `conflict`: the vehicle does not fit;
  - `review`: small margin, or an unclear relation;
  - `no_data`: a structure with no usable value;
  - `no_known_conflict`.

  A route takes its worst status. Heights are compared in integer millimetres. The 200 mm review
  margin is a demo assumption, not a standard.

- **Under or over?** TMR structure lines follow the deck, i.e. the road carried on the structure.
  A route that crosses the line passes under it. A route that runs along it passes over, but only
  when OpenStreetMap confirms a bridge deck or a lower road; otherwise the relation is unclear and
  the result is `review`. This rule comes from checking the real data first
  ([`docs/data-findings.md`](docs/data-findings.md)). Twelve reference cases were reviewed by hand
  on the map and in Street View.
- **OpenStreetMap can only make a result worse.** When OSM and the official value differ, the more
  restrictive one counts. A structure with no official value is at best `no_data`, whatever OSM
  says.
- **Gaps are reported, never hidden.** An OpenStreetMap bridge over the route with no official
  record is reported as `no_data`. If the data or the routing service fails, the API returns an
  error, never a clean route.

All decisions and their reasons are in [`docs/decisions.md`](docs/decisions.md).

## Limitations

- The official data covers structures managed by Transport and Main Roads only. Structures on toll
  roads, private port roads and council roads may be missing, or known only from OpenStreetMap.
  Structures missing from both sources are not found.
- The published clearance is neither described as measured nor as signed: the metadata does not
  say which. The record date in the data is an extract date, not a survey date.
- A road running along and beneath a viaduct could look like it passes over. No such case was
  found in the demo area, but it cannot be ruled out.
- Weight limits come only from OpenStreetMap, whose tags do not always say which vehicle
  combination they apply to. Over-limit results are `review`, not `conflict`.
- Width, length, legal access (NHVR networks, notices and permits), traffic and closures are not
  checked.
- Demo area only: longitude 152.90 to 153.60, latitude -28.20 to -27.30, roughly Gold Coast to
  Brisbane. Routes that leave it are rejected rather than checked in part.
- Routing uses the public Valhalla server, which has a fair-use limit. Saved scenarios and GeoJSON
  uploads work without it.

## Architecture

```
src/domain/     pure rules (height, weight, relation, findings). No I/O. ESLint-enforced.
src/matching/   PostGIS prefilters on the active data + checkRoute()
src/routing/    RouteProvider interface, Valhalla provider, saved scenarios, polyline decoding
src/ingest/     download, validate and load TMR and OSM data as versioned snapshots
src/api/        request/response schemas (Zod), POST /api/check handler
src/app/        Next.js pages and API routes; src/components/ the map and panels
scripts/phase0/ the frozen data spike and saved real samples behind docs/data-findings.md
```

- **App:** Next.js (App Router) and strict TypeScript.
- **Map:** MapLibre GL JS with OpenFreeMap tiles.
- **Data:** PostgreSQL and PostGIS, with geometries in GDA2020 / MGA zone 56 (EPSG:7856). SQL is
  hand-written with `pg` and versioned migrations.
- **Tests:** Vitest (unit and integration, against a real PostGIS), Playwright with axe
  (end-to-end), GitHub Actions.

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

## Deploy (Vercel + Neon)

1. Create a Neon project with PostgreSQL 17 (PostGIS is enabled by the first migration).
2. Using Neon's **direct** connection string (`sslmode=verify-full`), run:
   `DATABASE_URL=... pnpm db:migrate` and `DATABASE_URL=... pnpm ingest`.
3. In Vercel, set `DATABASE_URL` to Neon's **pooled** connection string. `vercel.json` runs the
   functions in Sydney (`syd1`).
4. After deploying, run `pnpm test:smoke https://<deployment>`.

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

## How it was built

This project was built with an AI coding assistant (Claude Code), working phase by phase from a
written plan. Each phase had acceptance criteria and stopped for review at key points. The checks
around the AI's work were:

- **Data before code.** A spike with real data (`scripts/phase0/`) tested the initial assumptions.
  It changed the core matching rule before any app code was written.
- **Tests first for the rules.** The rule-engine tests were committed before the implementation.
  Tests were never deleted or weakened to make them pass. When a test was wrong about the data,
  the change and its reason are in the commit history.
- **Human review of real cases.** The author reviewed the reference cases in the map and in Street
  View before they were used as tests.
- **Automated gates in CI:**
  - lint, format, strict type checking
  - unit and integration tests against PostGIS
  - at least 95 % branch coverage for `src/domain/`
  - end-to-end tests, including keyboard use, axe accessibility checks and a ban on wording such
    as "safe"
  - dependency audit and a secret scan of the whole git history
- **Review log.** [`docs/ai-review-log.md`](docs/ai-review-log.md) records what the AI produced,
  what was wrong or risky, and how it was found and fixed.

## Next steps

- Deploy and add the live link.
- Check the published clearance against signs on site for a sample of structures.
- Add other official sources, such as council and rail bridge datasets, with the same evidence
  model.
- Suggest an alternative route when there is a conflict, and check the alternative with the same
  rules.

## Data and attribution

- © State of Queensland (Transport and Main Roads), CC BY 3.0 AU — _Structure clearances - Queensland_
- © OpenStreetMap contributors, ODbL 1.0 — limits, bridges and routes (via Valhalla on the FOSSGIS public server)
- © Brisbane City Council, CC BY 4.0 — reviewed in Phase 0, not loaded
- Map tiles: OpenFreeMap, © OpenMapTiles, data © OpenStreetMap contributors

## Licence

Code: [MIT](LICENSE). Data keeps its own licence (above).
