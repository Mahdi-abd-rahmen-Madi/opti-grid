# OptiGrid — FTTH Rollout Planner, Optical Budget & OTDR Fault OSS

[![CI](https://github.com/Mahdi-abd-rahmen-Madi/opti-grid/actions/workflows/ci.yml/badge.svg)](https://github.com/Mahdi-abd-rahmen-Madi/opti-grid/actions/workflows/ci.yml)
[![Go 1.22+](https://img.shields.io/badge/Go-1.22+-00ADD8?logo=go&logoColor=white)](https://go.dev/)
[![PostGIS 16](https://img.shields.io/badge/PostGIS-16-336791?logo=postgresql&logoColor=white)](https://postgis.net/)
[![MapLibre GL 5](https://img.shields.io/badge/MapLibre_GL-5.1-396CB2?logo=maplibre&logoColor=white)](https://maplibre.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Docker + Caddy](https://img.shields.io/badge/Deploy-Docker_%2B_Caddy-2496ED?logo=docker&logoColor=white)](docker-compose.yml)

> Full-stack **FTTH / GPON engineering & OSS operations platform** built with **Go**, **PostGIS**, **MapLibre GL JS 5**, **React 19**, **Docker**, and **Caddy** — combining automated street-graph fiber design, ITU-T G.984 optical power budget analysis, CAPEX/BOQ estimation, GraceTHD-inspired exports, and real-time **OTDR fiber-cut fault localization & blast-radius tracing**.

**Live Demo (GitHub Pages · Zero-Server Real Courbevoie Data):** https://mahdi-abd-rahmen-madi.github.io/opti-grid/

![OptiGrid 3D FTTH & OTDR Intelligence](docs/demo.gif)

---

## Why This Project Exists

FTTH rollout and telecom operations teams rely on two tightly coupled spatial workflows that rarely live cleanly in one open-source architecture:

1. **Design & Build (Rollout Engineering):** Routing **Feeder (NRO → SRO)**, **Distribution (SRO → PBO)**, and **Drop (PBO → Premises)** cables along real street graphs, sizing fiber strand counts (`12F`–`144F`) with spare capacity, verifying **GPON Class B+ (`28 dB`) / Class C+ (`32 dB`)** optical power budgets at `1310nm` & `1550nm`, and calculating **Bill of Quantities (BOQ)** & **Cost per Home Passed (CPHP)**.
2. **Operate & Restore (OSS / NOC):** Taking an **OTDR** fault distance reading (e.g., *"break at 420m on Feeder `F-NRO01-SRO-92-03`"*), pinpointing the exact GPS coordinate via linear referencing (`ST_LineInterpolatePoint`), dispatching crews to the nearest **Telecom Chamber (`L2T`/`L3T`)**, and traversing the directed optical graph downstream to quantify affected subscribers and **Tier-1 SLA critical sites** (hospitals, 5G macro backhaul towers).

---

## Key Capabilities

- **Guided 6-Chapter StoryMap (`StoryTour.tsx`):** Auto-playing 3D camera choreography walking through the real French open datasets, NRO→SRO street-graph routing, GPON `1:64` optical stress testing, OTDR break pinpointing, and Tier-1 SLA blast radius before unlocking Explorer Mode (`?explore=1` bypasses directly to Explorer Mode).
- **Mode 1 — FTTH Planner & BOQ (`1`):**
  - Real French open-data FTTH district in **Courbevoie (INSEE 92026, Hauts-de-Seine)**:
    - **Buildings:** **1,850 real Courbevoie buildings** (**289 CSTB BDNB** multi-unit towers with Lambert-93 → WGS84 polygons, BAN addresses, heights, and DPE classes + **1,561 non-overlapping IGN BD TOPO v3** residential/mid-rise footprints) totaling **35,846 real logements (Homes Passed)**.
    - **NRO (Central Office):** Real Orange *Central téléphonique Courbevoie* (`[2.258637, 48.899164]`) from **MagOSM / OpenStreetMap France WFS** (`magosm:telecom_exchange_point`).
    - **Road Network:** 3,223-node / 3,731-edge connected street graph from **IGN Géoplateforme BD TOPO v3** (`BDTOPO_V3:troncon_de_route`) powering Dijkstra street-level fiber routing (`1 NRO → 4 SRO/PM → 48 PBO → 1,850 buildings`, 1,902 cables, 24 Telecom Chambers).
  - Reproducible real-data ingestion pipeline: `cd backend && go run ./cmd/ingest`.
  - Live **GPON Class B+ / C+**, **1:32 vs. 1:64 PLC Splitter**, underground trenching cost (`€/m`), and aerial share tuning.
  - Click any 3D building to inspect its **Optical Link Budget Waterfall** (`OLT TX +3.5 dBm` → fiber attenuation → splitter → fusion splices → APC connectors → `ONT RX` & dB margin).
  - Instant **BOQ & CAPEX / Cost per Home Passed** + 1-click **GraceTHD-inspired JSON export** (`t_noeud`, `t_ptech`, `t_cable`, `t_suf`).
- **Mode 2 — OTDR Fault & Blast-Radius Tracer (`2`):**
  - Select any Feeder/Distribution cable and scrub the **OTDR distance slider** — or click any fiber span directly on the map — to simulate a fiber cut.
  - Computes exact break GPS via linear referencing, draws the dispatch vector to the **nearest Telecom Chamber**, illuminates the **crimson downstream outage tree** (with Tier-1 SLA alerts), and renders a live **1550nm OTDR Backscatter Trace** with Fresnel reflection spike.
- **Dual-Mode Architecture:**
  - Runs against the live **Go + PostGIS** backend (`/api/plan`, `/api/otdr/trace`, `/api/export/gracethd`, `/api/metrics`) in Docker or local dev, and seamlessly falls back to a deterministic client-side TypeScript mirror when hosted statically on **GitHub Pages**.

---

## Architecture

```mermaid
flowchart LR
  User["Browser (MapLibre GL JS 5 · 3D WebGL2)"] --> Caddy["Caddy 2 Reverse Proxy\n(HTTP/2 + Zstd/Gzip)"]
  Caddy -->|"Static SPA"| Web["React 19 + TypeScript\n(FTTH Planner + OTDR HUD)"]
  Caddy -->|"/api/*"| Go["Go 1.22+ Spatial Engine\n(Dijkstra + GPON Physics + BFS)"]
  Go -->|"GIST Index + ST_LineInterpolatePoint"| PG["PostgreSQL 16 + PostGIS\n(GraceTHD-inspired Schema)"]
  Go -->|"/api/metrics"| Telemetry["Live p50/p95 Latency Telemetry"]
```

---

## Quickstart

### 1. Full Self-Hosted Stack (PostGIS + Go + React + Caddy)
```bash
docker compose up --build
```
Open `http://localhost:8080`.

### 2. Local Development (Go Backend + Vite Frontend)
```bash
# Terminal 1 — Go backend (standalone in-memory mode, or set DATABASE_URL for PostGIS)
cd backend
go run ./cmd/server

# Terminal 2 — React + MapLibre frontend
cd frontend
npm install
npm run dev
```
Open `http://localhost:5174`.

---

## Verification & Load Benchmarking

```bash
# Backend unit tests (Dijkstra, GPON dB budget, cable sizing, OTDR blast-radius BFS)
cd backend && go test -v ./...

# Frontend typecheck & production bundle
cd frontend && npm run typecheck && npm run build

# Reproducible k6 API load test (25 VUs against /api/plan and /api/otdr/trace)
k6 run bench/loadtest.js
```

---

## Project Structure

```text
optigrid/
├── backend/
│   ├── cmd/server/main.go          # Go HTTP API + live p50/p95 latency tracker
│   ├── internal/data/courbevoie.go # Courbevoie / La Défense street graph & FTTH seed
│   ├── internal/engine/engine.go   # Dijkstra router, GPON dB physics, OTDR tracer
│   ├── internal/store/postgis.go   # PostGIS persistence & ST_LineInterpolatePoint
│   └── Dockerfile                  # Multi-stage static Go Alpine image
├── db/schema.sql                   # GraceTHD-inspired PostGIS schema + GIST indexes
├── frontend/                       # React 19 + TypeScript + MapLibre GL JS 5
├── bench/loadtest.js               # k6 load benchmark for /api/plan & /api/otdr/trace
├── Caddyfile                       # Reverse proxy & compression config
└── docker-compose.yml              # PostGIS 16 + Go + Nginx + Caddy stack
```
