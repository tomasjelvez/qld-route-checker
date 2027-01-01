# CLAUDE.md

Technical rules for working on QLD Route Checker. Read this before changing code.

## What this is

A web demo that takes a route and a vehicle's dimensions, checks them against Queensland open data,
and explains what could be checked, what could not, and the source of every finding. It is a
verification layer that does not depend on the routing provider.

## Safety and wording (never break these)

- The UI, the API and the README never describe a route as "safe", "legal", "approved",
  "compliant" or "verified".
- The best possible result is `no_known_conflict`, shown as "No known conflict in the data we
  loaded".
- This notice is always visible: "Demo only. Not for real navigation. Always follow road signs,
  permits and NHVR requirements."
- When in doubt, the result is `review` or `no_data`. A doubtful record is never dropped silently.
- If a data source or the database fails, the API returns an error, never a clean route.
- A route that leaves the loaded area returns `OUT_OF_AREA`. Never check part of a route without
  saying so.
- Width, length, legal access, traffic and closures are **not checked**, and the UI says so.

## Data

- Never invent data, fields, bridges or clearances. Synthetic data lives only in tests, and its
  names contain `synthetic`.
- Every record keeps its source, source URL, licence and download date.
- Official data (TMR) and OpenStreetMap data live in separate tables.
- The TMR clearance is called "published clearance". It is not described as measured or signed,
  and `vertical_clearance_date` is not shown as a measurement date.
- Do not scrape the NHVR map, HERE or third-party websites.
- Attribution: © State of Queensland (Transport and Main Roads), CC BY 3.0 AU; © OpenStreetMap
  contributors, ODbL; © Brisbane City Council, CC BY 4.0.
- Evidence for the data rules: `docs/data-findings.md`. Decisions: `docs/decisions.md`.

## Rules engine

- Heights are compared in **integer millimetres**.
- Geometry is computed in metres in EPSG:7856 (GDA2020 / MGA zone 56).
- The route–structure relation uses geometry plus OSM bridge, tunnel and layer evidence (decision
  D1). Street names and `on_roads` / `over_roads` never decide it.
- The review margin (200 mm) is a configurable demo assumption, not a standard.
- OpenStreetMap values can make a result worse, never better (decision D13). A structure without a
  usable official value is at best `no_data`.
- `src/domain/` must keep at least 95 % branch coverage: `pnpm test:coverage`.

## Architecture

```
src/app/         pages and API routes (Next.js App Router)
src/components/  React components
src/domain/      pure rules: no network, no database, no React
src/routing/     RouteProvider interface, Valhalla, GeoJSON
src/matching/    PostGIS queries and route-structure relation
src/ingest/      download, validation and loading
src/db/          pool, migrations, health check
tests/unit  tests/integration  tests/e2e
scripts/phase0/  frozen data spike with saved samples (not imported by the app)
```

- `src/domain/` must not import other layers, React, Next.js, `pg` or Node I/O modules. ESLint
  enforces this (`eslint.config.mjs`, tested in `tests/unit/domain-boundary.test.ts`).
- SQL is written by hand with `pg` and is always parameterised. Schema changes are new files in
  `src/db/migrations/`. Never edit a migration that has been applied; the runner rejects changed
  checksums.
- External input (requests, downloaded data) is validated with Zod.
- Ingest downloads everything first and loads all sources in one transaction. A new snapshot
  becomes active only if everything succeeds. A record that fails validation is rejected and
  listed in the stored report, never dropped silently.
- Tests never call live services. They use the saved samples in `data/phase0/samples/` and
  `tests/fixtures/`.

## External services

- Valhalla is called only from the server, with a timeout, a cache and at most 1 request per
  second across all instances. CI never calls the public Valhalla server.
- Identifying User-Agents contain only the app name and version. No personal data in requests.

## Commands

```sh
pnpm install
pnpm db:up            # PostGIS in Docker (port 54329)
pnpm db:migrate       # apply migrations (safe to repeat)
pnpm ingest           # download and load TMR + OSM data as new snapshots (live services)
pnpm dev
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test             # unit + integration (needs the database)
pnpm db:seed-samples && pnpm build && CI=1 pnpm test:e2e
```

## Working rules

- Write the rule-engine tests before the code.
- Never delete, skip or weaken a test to make it pass.
- Integration tests fail, they do not skip, when the database is missing.
- Before adding a dependency, confirm it exists on npm, is maintained and has a compatible
  licence. Pin exact versions and commit the lockfile.
- Small commits with English messages. Code, UI, comments and docs are in English.
- No secrets in the repo. Keep `.env.example` up to date.
