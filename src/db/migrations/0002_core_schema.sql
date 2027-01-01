-- Core tables. Geometries are stored in GDA2020 / MGA zone 56 (EPSG:7856) so distances are in metres.

CREATE TABLE data_snapshot (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL,
  source_url text NOT NULL,
  licence text NOT NULL,
  fetched_at timestamptz NOT NULL,
  record_count integer NOT NULL CHECK (record_count >= 0),
  checksum text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- At most one active snapshot per source.
CREATE UNIQUE INDEX data_snapshot_one_active_per_source ON data_snapshot (source) WHERE is_active;

-- Official TMR structure clearance records (layers 21-24).
CREATE TABLE structure (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES data_snapshot (id) ON DELETE CASCADE,
  source_layer smallint NOT NULL,
  source_object_id bigint NOT NULL,
  structure_id text NOT NULL,            -- not unique: one structure can have several lines
  name text,
  type text,
  manager text,
  clearance_mm integer CHECK (clearance_mm IS NULL OR clearance_mm > 0), -- null when no usable value
  clearance_date timestamptz,            -- published record date, not a measurement date
  on_roads text,
  over_roads text,
  raw jsonb NOT NULL,
  geom geometry(LineString, 7856) NOT NULL,
  UNIQUE (snapshot_id, source_layer, source_object_id)
);
CREATE INDEX structure_geom_gix ON structure USING gist (geom);
CREATE INDEX structure_structure_id_idx ON structure (snapshot_id, structure_id);

-- OpenStreetMap restrictions (maxheight, maxheight:physical, maxweight). Kept apart from official data.
CREATE TABLE osm_restriction (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES data_snapshot (id) ON DELETE CASCADE,
  osm_type text NOT NULL CHECK (osm_type IN ('node', 'way')),
  osm_id bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('maxheight', 'maxheight:physical', 'maxweight')),
  raw_value text NOT NULL,
  value_mm integer CHECK (value_mm IS NULL OR value_mm > 0),
  value_kg integer CHECK (value_kg IS NULL OR value_kg > 0),
  road_name text,
  geom geometry(Geometry, 7856) NOT NULL,
  UNIQUE (snapshot_id, osm_type, osm_id, kind)
);
CREATE INDEX osm_restriction_geom_gix ON osm_restriction USING gist (geom);

-- OSM ways near TMR structures, used as evidence for the route-structure relation (decision D1).
CREATE TABLE osm_way_context (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES data_snapshot (id) ON DELETE CASCADE,
  osm_id bigint NOT NULL,
  tags jsonb NOT NULL,
  geom geometry(LineString, 7856) NOT NULL,
  UNIQUE (snapshot_id, osm_id)
);
CREATE INDEX osm_way_context_geom_gix ON osm_way_context USING gist (geom);

-- All OSM bridges in the demo area, to report structures with no official record (decision D3).
CREATE TABLE osm_bridge (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES data_snapshot (id) ON DELETE CASCADE,
  osm_id bigint NOT NULL,
  tags jsonb NOT NULL,
  geom geometry(LineString, 7856) NOT NULL,
  UNIQUE (snapshot_id, osm_id)
);
CREATE INDEX osm_bridge_geom_gix ON osm_bridge USING gist (geom);

CREATE TABLE route_cache (
  key text PRIMARY KEY,
  provider text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX route_cache_expires_idx ON route_cache (expires_at);

-- Shared request pacing for external providers across server instances (decision D9).
CREATE TABLE provider_rate_limit (
  provider text PRIMARY KEY,
  last_request_at timestamptz NOT NULL DEFAULT 'epoch'
);
