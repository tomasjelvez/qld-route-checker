# Decisions

Each entry gives the decision, the reason and where the evidence is. Newest first.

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
