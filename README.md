# QLD Route Checker

Checks a route and a vehicle's dimensions against Queensland open data. For every finding it
shows what could be checked, what could not, and the source.

> **Demo only. Not for real navigation. Always follow road signs, permits and NHVR requirements.**

**Status:** project foundation. The route checker itself is not built yet.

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

## Checks

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test                  # unit + integration; needs the database from `pnpm db:up`
pnpm build
pnpm exec playwright install chromium
CI=1 pnpm test:e2e         # runs against the production build
```

## Data and attribution

- © State of Queensland (Transport and Main Roads), CC BY 3.0 AU
- © OpenStreetMap contributors, ODbL 1.0
- © Brisbane City Council, CC BY 4.0
