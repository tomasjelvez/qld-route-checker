# Test fixtures

Real responses saved once so integration tests never call live services.

| File                              | Source                                                    | Saved      | Licence                                |
| --------------------------------- | --------------------------------------------------------- | ---------- | -------------------------------------- |
| `osm-restrictions-demo-area.json` | Overpass API, `RESTRICTIONS_QUERY` in `src/ingest/osm.ts` | 2027-01-01 | ODbL 1.0, © OpenStreetMap contributors |

The integration tests also serve the Phase 0 samples in `data/phase0/samples/` (TMR layers 21–24,
OSM ways near structures, OSM bridges); see that folder's `manifest.json`.

Synthetic records are generated inside the tests and always have `synthetic` in their names.
