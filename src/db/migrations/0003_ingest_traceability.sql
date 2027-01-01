-- Traceability for ingest (plan Phase 2). The tables are still empty when this runs.

CREATE TABLE ingest_run (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  report jsonb,
  error text
);

ALTER TABLE data_snapshot
  ADD COLUMN ingest_run_id bigint REFERENCES ingest_run (id),
  ADD COLUMN request text; -- exact query sent (e.g. the Overpass QL), when the URL alone is not enough

-- URL that returns exactly this record from the official service.
ALTER TABLE structure ADD COLUMN record_url text NOT NULL;

-- How the raw OSM value was read: a usable value, explicit "none", a structure without a usable value,
-- or text the parser does not understand. Only 'value' rows carry value_mm / value_kg.
ALTER TABLE osm_restriction
  ADD COLUMN parse_status text NOT NULL CHECK (parse_status IN ('value', 'none', 'unknown', 'invalid')),
  ADD CONSTRAINT osm_restriction_value_matches_status CHECK (
    (parse_status = 'value') = (value_mm IS NOT NULL OR value_kg IS NOT NULL)
  );
