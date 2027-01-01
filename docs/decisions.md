# Decisions

Each entry gives the decision, the reason and where the evidence is. Newest first.

## 2027-01-01: Fixes after review

### D25. OSM limits attach to every structure they cover

- **Bug:** results changed with route direction. The Loganholme cycleway bridge had 3.6 m one way and
  `no_data` the other, and the second Witton Road structure changed between 4.2 m and 4.1 m.
- **Causes:**
  - An OSM limit covering two structures went to "the first" one, and which one is first depends on
    direction.
  - Distances were measured to any record already in a group, including OSM limits attached earlier,
    so limits chained along a road in processing order.
- **Fix:**
  - Groups are connected components.
  - An OSM limit is evidence for every structure whose position its stretch of route covers (within
    30 m), measured to the structure's own records only.
  - Ties break on record id.
- **Tests:** every saved route, reversed, gives the same findings, statuses and limits. A unit test
  also feeds the same records in reverse order.
- **Effect:** OSM limits that cover no structure are now findings of their own. For example, OSM tags
  part of the local Pacific Highway at Loganholme `maxheight:physical=3.6`. Under D13 that is a
  conflict with no official record, and it is now shown instead of being folded into a nearby bridge.

### D26. A merged finding takes its relation from the record that decides its status

- **Bug:** Oxenford (2 lines under, 2 ambiguous) reported relation `under` with status `review` and
  an "unclear" reason, and the headline called an 1100 mm margin "small".
- **Fix:**
  - The relation and reason come from the record that decides the status.
  - Headlines only say "small margin" below 200 mm.

### D27. The map is isolated from the results

- **Bug:** without WebGL, MapLibre threw during start-up and the whole page failed.
- **Fix:**
  - The map checks for WebGL first, and runs inside an error boundary.
  - When it cannot start, a notice replaces it, and the results, findings and evidence keep working.

### D28. Interface changes after review

- After "Check route", focus and the view move to the result.
- The map frames the whole route and only moves to a finding when the user picks one.
- The car/truck comparison draws both routes (the other one dashed).
- Findings with no known conflict are grouped in one collapsed entry.
- The evidence lists each source once.
- The footer links the author, GitHub and a "How it works" page.

## 2027-01-01: Phase 6 (review and deployment prep)

### D23. Hosting setup

- **Neon:** project in the owner's personal organisation, in Sydney (`aws-ap-southeast-2`), with
  PostgreSQL 17.12 and PostGIS 3.5.7. That matches the `postgis/postgis:17-3.5` image used locally
  and in CI.
- **Which connection for what:** the app uses the pooled connection string. Migrations and ingest
  use the direct one, because the migration lock is a session-level advisory lock, which a
  transaction-mode pooler does not keep.
- **SSL:** connection strings use `sslmode=verify-full`, which is the current `pg` behaviour stated
  explicitly. Plain `require` will mean less in the next major version of `pg`.
- **Vercel:** functions run in `syd1`, next to the database. `DATABASE_URL` is a sensitive
  variable for Production and Preview.
- The Vercel project is **not connected to GitHub** until the owner approves deployment, so a push
  cannot deploy by accident.

### D24. Security review findings

- `pnpm audit` flagged a critical advisory in pnpm itself (GHSA-jg5c-8mvg-5wph, pnpm 12.0–12.9).
  The project now pins pnpm 12.30.1; the app dependencies had no advisories.
- gitleaks over the full git history found one match: a public Mapillary id in an OSM tag. It is
  listed in `.gitleaksignore`. CI now runs this scan on every push.
- Every SQL statement passes external values as parameters. The only interpolated strings are code
  constants and a table name from a closed type.
- CSP: `script-src` allows `'unsafe-inline'` because Next.js inlines bootstrap scripts and nonces
  are not set up. Everything else is limited to this site and the map tiles.

## 2027-01-01: Phase 5 (interface)

### D20. What the first screen shows

- The server checks the "Logan River bridges: car route" scenario before the page is sent, so the
  first screen already has a result.
- Results come before the form, and the first finding's evidence is open. Among the most severe
  findings, the first one opened is one backed by an official record.
- A comparison option checks the same Logan River trip with the car and truck profiles, and the
  user can switch which one the map shows.

### D21. How statuses and structures are presented

- Each status always has text, an icon and a colour: Conflict ✕, Needs review !, No data ?, No
  known conflict ○. No checkmark is used, so a result never looks "approved".
- Finding headlines are plain sentences, e.g. "Does not fit: 3.6 m clearance, vehicle 4.3 m", and
  never show internal status names.
- OSM bridges with no name are called "Unnamed cycleway bridge" and so on, not by their raw tag.
- The demo notice is sticky at the top. The data and map attribution is fixed at the bottom.

### D22. End-to-end tests run offline except for map tiles

- CI loads the saved samples into PostgreSQL (`pnpm db:seed-samples`).
- The app is started with `VALHALLA_URL` pointing to a closed port. So the public Valhalla server
  is never called, and the "routing down" state is tested for real.
- OpenFreeMap tiles are still loaded over the internet.

## 2027-01-01: Phase 4 (routing and API)

### D17. Routes come from providers; the check never knows which

- `RouteProvider` (in `src/routing/`) turns two points into coordinates.
- ESLint stops `src/domain/` and `src/matching/` from importing `routing/` or `api/`, so adding a
  provider cannot touch them. This is tested in `tests/unit/domain-boundary.test.ts`.
- The API also accepts `{ "type": "scenario", "id": ... }` alongside the plan's `points` and
  `geojson`. Saved scenarios never call the routing service.

### D18. Error mapping

- Valhalla's "no path" codes (154, 170, 171, 440–443) become `ROUTE_NOT_FOUND`.
- Everything else from Valhalla becomes `ROUTING_UNAVAILABLE`: other 4xx, 429, 5xx, a timeout after
  10 s, or an invalid body. A Valhalla 429 is not the user's fault, so it is not `RATE_LIMITED`.
- Unexpected errors, database failures included, become `DATA_UNAVAILABLE`, never a clean route.

### D19. Rate limits live in PostgreSQL

- Valhalla pacing is one row per provider, updated only when at least 1 second has passed. A
  request waits up to 3 s for a slot, then answers `ROUTING_UNAVAILABLE`.
- The per-client API limit (30 per minute) counts per minute in `api_rate_limit`, keyed by a hash of
  the client address. No raw IP address is stored.

## 2027-01-01: Phase 3 (rule engine)

### D13. OpenStreetMap values can make a result worse, never better

_Approved by the project owner on 2027-01-01._

- Each height finding starts from the official status. A structure with no official record, or
  with no usable official value, starts at `no_data`.
- OSM values are then applied, and the worst status wins.
- So OSM can turn `no_known_conflict` into `review` or `conflict`, or `no_data` into `conflict`. It
  can never clear a structure on its own. Example: Darra Rail has no official value and OSM says
  9.1 m; the finding stays `no_data` (RC07).
- **Why:** OSM is volunteer data. Plan §6.2 asks for the more restrictive value, and plan §4.1
  says "when in doubt, `review` or `no_data`".

### D14. How records become findings

- Lines of one `structure_id` within 100 m along the route are one pass of one structure. They
  are merged, keeping every source and the most restrictive value.
- The worst relation wins: if any line is `ambiguous`, the structure is at least `review`.
- OSM limits and OSM bridges attach to an official structure when the stretch of route they cover
  is within 30 m of it; otherwise they are findings of their own.
- A structure the route only passes over or beside becomes one `excluded` entry with its reason.
- The route is split into equal segments of at most 500 m. Each segment takes the worst status of
  its findings; a segment with none is `no_known_conflict`.
- Finding ids are the position plus the lowest record id, so they stay the same for any vehicle
  size.

### D15. Measured result proportions (vehicle 4.3 m, saved real routes)

- Main route (Southport – Port of Brisbane, 85.8 km, truck profile): 35 height findings. Of these,
  0 are `conflict`, 2 `review` (both because the relation is ambiguous), 5 `no_data` (the 5 OSM
  bridges with no official record) and 28 `no_known_conflict`. 14 structures are excluded because
  the route passes over or beside them. No weight limit applies to this route.
- 2 `review` out of 35 findings (6 %) is acceptable. Helensvale Road (RC11) misses the 4 m deck
  tolerance by 0.4 m. Oxenford has 2 of its 4 lines 10.5 m from the route. Both stay visible.

### D16. ESLint 10 with peer warnings

- `eslint-config-next` 16.5.3 brings plugins (`import`, `jsx-a11y`, `react`) that do not yet list
  ESLint 10 as a peer.
- ESLint 9 satisfies them but is no longer supported upstream, so ESLint 10.17.0 stays.
- Lint and the `src/domain/` boundary tests pass with it.

## 2027-01-01: Phase 2 (data loading)

### D10. One ingest run loads every source together, or nothing

- `pnpm ingest` downloads the TMR layers and the three OSM datasets first. It then loads them as
  new snapshots and activates all of them in a single transaction.
- Any download, count or validation failure leaves the previous snapshots active.
- One previous snapshot per source is kept for rollback.
- **Why:** OSM context and bridges are evidence for the official structures, so mixing versions
  from different runs would make findings hard to explain.

### D11. Every run stores its report, including rejected records

- Each run is stored in the `ingest_run` table with status, error, per-layer counts and every
  rejected record (with its reasons and raw data). This happens even when the run fails.
- Each structure row stores a `record_url` that returns exactly that record from the TMR service.

### D12. How OSM values are read

- `parse_status` is one of `value`, `none` (explicitly no restriction), `unknown` (`default`,
  `below_default`: a structure with no usable number) or `invalid` (unrecognised text, e.g.
  `maxweight=inf`, which is in the demo area but is not a documented OSM value).
- Only `value` rows carry a number.
- Decimal text is converted with integer arithmetic. Extra precision is rounded down, which is the
  conservative side for a limit.

## 2027-01-01: Phase 0 outcomes

### D1. The route–structure relation is decided by geometry plus OSM evidence

- The TMR structure line follows the deck, i.e. the road carried **on** the structure. A route that
  runs along the line is `over`. A route that crosses it at ≥ 30° is `under`.
- `over` requires OSM confirmation: a parallel `bridge`/`layer≥1` way, or a crossing
  `tunnel`/`layer≤-1` way. Without it the relation is `ambiguous`.
- Full rule and parameters: [`data-findings.md` §9](data-findings.md#9-section-55-rule-corrected-and-approved).
- **Why:** 83 % of TMR lines lie within 3 m of an OSM bridge way. A plain 15 m buffer would raise false
  conflicts on the main corridor (Logan River 3.6 m, Main Street 3.8 m).

### D2. Street names and `on_roads` / `over_roads` do not decide the relation

- They are shown as context only.
- **Why:** they are unreliable (40 % of `over_roads` are null, and some records are contradictory).
  They also differ in format from routing names, and a GeoJSON route has no names at all. Keeping
  them out means the same geometry gives the same findings whichever provider produced the route.

### D3. OSM bridges with no official record become `no_data` findings

- An OSM bridge crossing the route at ≥ 30° with no TMR line within 30 m is reported with source
  OSM and status `no_data`.
- **Why:** TMR records cover structures managed by TMR only. On the main corridor, 5 structures
  (e.g. Meadowlands Road over the Gateway Motorway) have no official record. Without this rule they
  would be silently ignored.

### D4. Ambiguous findings always show the published clearance and the margin

- The height rule (plan §5.3) is unchanged: `ambiguous` still gives `review`.
- The reason text states the published clearance and margin, and says when the vehicle would not
  fit.
- **Why:** so that a 3.0 m structure in `review` never reads like a 6 m one.

### D5. The clearance value is called "published clearance (TMR)"

- The UI and API never call it "measured" or "signed".
- `vertical_clearance_date` is not shown as a measurement date.
- **Why:** the metadata does not say how the values were obtained. The date field is the same
  extract timestamp (10–11 Sep 2025) for every record.

### D6. Data model additions (adjusting plan §7.3)

- `osm_way_context`: OSM ways near each structure, with `bridge`, `tunnel` and `layer` tags.
  It is used by D1.
- `osm_bridge`: all OSM bridges in the demo area. It is used by D3.
- Both tables stay separate from the official tables, with ODbL attribution.
- Findings merge the lines of one `structure_id` into one finding per pass.

### D7. Phase 0 code stays as a frozen spike

- `scripts/phase0/` keeps its own `package.json`. Its saved samples are the reproducible evidence
  for this file and for `data-findings.md`.
- The rules are re-implemented in `src/domain/` in Phase 3, tests first. The spike is not imported
  by the app.

### D8. Version control starts in Phase 1

- `git init` is the first step of Phase 1. The private plan file is already in `.gitignore`.

### D9. Valhalla rate limiting must work across serverless instances

- The 1 request/second limit (plan Phase 4) will use shared state in PostgreSQL (one row per
  provider with the last request time, updated with a conditional `UPDATE`). No new service is
  added.
- Identifying User-Agent: the app name and version only.
