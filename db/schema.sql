-- OptiGrid — GraceTHD-inspired PostGIS Schema for FTTH Networks (EPSG:4326)
CREATE EXTENSION IF NOT EXISTS postgis;

-- Optical Network Nodes (t_noeud / t_ebp): NRO (OLT), SRO (PM), PBO
CREATE TABLE IF NOT EXISTS ftth_nodes (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    node_type       TEXT NOT NULL CHECK (node_type IN ('NRO', 'SRO', 'PBO')),
    parent_id       TEXT REFERENCES ftth_nodes(id),
    splitter_ratio  TEXT,
    capacity_fo     INTEGER NOT NULL DEFAULT 0,
    geom            GEOMETRY(Point, 4326) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Telecom Chambers / Manholes (t_ptech / Chambres Télécom)
CREATE TABLE IF NOT EXISTS ftth_chambers (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    chamber_type    TEXT NOT NULL DEFAULT 'L2T',
    street_name     TEXT NOT NULL,
    geom            GEOMETRY(Point, 4326) NOT NULL
);

-- Optical Fiber Cables (t_cable / t_cableline): Feeder, Distribution, Drop
CREATE TABLE IF NOT EXISTS ftth_cables (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    tier            TEXT NOT NULL CHECK (tier IN ('FEEDER', 'DISTRIBUTION', 'DROP')),
    from_node_id    TEXT NOT NULL,
    to_node_id      TEXT NOT NULL,
    fiber_count     INTEGER NOT NULL,
    deployment_mode TEXT NOT NULL CHECK (deployment_mode IN ('UNDERGROUND', 'AERIAL')),
    length_m        DOUBLE PRECISION NOT NULL,
    geom            GEOMETRY(LineString, 4326) NOT NULL
);

-- Premises / Buildings (t_suf / Homes Passed)
CREATE TABLE IF NOT EXISTS ftth_buildings (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    pbo_id          TEXT REFERENCES ftth_nodes(id),
    units           INTEGER NOT NULL DEFAULT 1,
    height_m        DOUBLE PRECISION NOT NULL DEFAULT 12.0,
    is_critical     BOOLEAN NOT NULL DEFAULT FALSE,
    critical_label  TEXT,
    optical_loss_db DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    budget_status   TEXT NOT NULL DEFAULT 'PASS',
    geom            GEOMETRY(Polygon, 4326) NOT NULL
);

-- Spatial GIST Indexes
CREATE INDEX IF NOT EXISTS idx_ftth_nodes_geom     ON ftth_nodes USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_ftth_chambers_geom  ON ftth_chambers USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_ftth_cables_geom    ON ftth_cables USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_ftth_buildings_geom ON ftth_buildings USING GIST (geom);
