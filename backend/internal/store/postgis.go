package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	_ "github.com/lib/pq"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

type PostGISStore struct {
	db *sql.DB
}

func Connect(dsn string) (*PostGISStore, error) {
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &PostGISStore{db: db}, nil
}

func (s *PostGISStore) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// SeedPlan idempotently writes the FTTH topology into PostGIS tables with EPSG:4326 geometries.
func (s *PostGISStore) SeedPlan(ctx context.Context, plan model.PlanResponse) error {
	if s == nil || s.db == nil {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Reset tables cleanly so updated ingested topologies never leave stale rows behind
	if _, err := tx.ExecContext(ctx, `TRUNCATE TABLE ftth_buildings, ftth_cables, ftth_chambers, ftth_nodes CASCADE`); err != nil {
		return err
	}

	for _, n := range plan.Nodes {
		var parent any
		if n.ParentID != "" {
			parent = n.ParentID
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO ftth_nodes (id, code, node_type, parent_id, splitter_ratio, capacity_fo, geom)
			VALUES ($1, $2, $3, $4, $5, $6, ST_SetSRID(ST_MakePoint($7, $8), 4326))
			ON CONFLICT (id) DO UPDATE SET
				splitter_ratio = EXCLUDED.splitter_ratio,
				capacity_fo = EXCLUDED.capacity_fo`,
			n.ID, n.Code, string(n.Type), parent, n.SplitterRatio, n.CapacityFO, n.Coord[0], n.Coord[1],
		)
		if err != nil {
			return err
		}
	}

	for _, ch := range plan.Chambers {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO ftth_chambers (id, code, chamber_type, street_name, geom)
			VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($5, $6), 4326))
			ON CONFLICT (id) DO NOTHING`,
			ch.ID, ch.Code, ch.ChamberType, ch.StreetName, ch.Coord[0], ch.Coord[1],
		)
		if err != nil {
			return err
		}
	}

	for _, c := range plan.Cables {
		wkt := lineStringWKT(c.Path)
		_, err := tx.ExecContext(ctx, `
			INSERT INTO ftth_cables (id, code, tier, from_node_id, to_node_id, fiber_count, deployment_mode, length_m, geom)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ST_GeomFromText($9, 4326))
			ON CONFLICT (id) DO UPDATE SET
				fiber_count = EXCLUDED.fiber_count,
				length_m = EXCLUDED.length_m,
				geom = EXCLUDED.geom`,
			c.ID, c.Code, string(c.Tier), c.FromNodeID, c.ToNodeID, c.FiberCount, c.DeploymentMode, c.LengthM, wkt,
		)
		if err != nil {
			return err
		}
	}

	for _, b := range plan.Buildings {
		if len(b.Footprint) < 4 {
			continue
		}
		wkt := polygonWKT(b.Footprint)
		_, err := tx.ExecContext(ctx, `
			INSERT INTO ftth_buildings (id, name, pbo_id, units, height_m, is_critical, critical_label, optical_loss_db, budget_status, geom)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, ST_GeomFromText($10, 4326))
			ON CONFLICT (id) DO UPDATE SET
				optical_loss_db = EXCLUDED.optical_loss_db,
				budget_status = EXCLUDED.budget_status`,
			b.ID, b.Name, b.PBOID, b.Units, b.HeightM, b.IsCritical, b.CriticalLabel, b.Budget.TotalLoss1310dB, string(b.Budget.Status), wkt,
		)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}

// InterpolateCablePoint runs PostGIS ST_LineInterpolatePoint directly in SQL when connected.
func (s *PostGISStore) InterpolateCablePoint(ctx context.Context, cableID string, fraction float64) (model.Coord, error) {
	var lon, lat float64
	if fraction < 0 {
		fraction = 0
	}
	if fraction > 1 {
		fraction = 1
	}
	err := s.db.QueryRowContext(ctx, `
		SELECT ST_X(pt), ST_Y(pt)
		FROM (SELECT ST_LineInterpolatePoint(geom, $2) AS pt FROM ftth_cables WHERE id = $1) q`,
		cableID, fraction,
	).Scan(&lon, &lat)
	if err != nil {
		return model.Coord{}, err
	}
	return model.Coord{lon, lat}, nil
}

func lineStringWKT(coords []model.Coord) string {
	parts := make([]string, 0, len(coords))
	for _, c := range coords {
		parts = append(parts, fmt.Sprintf("%.6f %.6f", c[0], c[1]))
	}
	return "LINESTRING(" + strings.Join(parts, ", ") + ")"
}

func polygonWKT(coords []model.Coord) string {
	ring := coords
	if len(ring) > 0 && ring[0] != ring[len(ring)-1] {
		ring = append(append([]model.Coord{}, ring...), ring[0])
	}
	parts := make([]string, 0, len(ring))
	for _, c := range ring {
		parts = append(parts, fmt.Sprintf("%.6f %.6f", c[0], c[1]))
	}
	return "POLYGON((" + strings.Join(parts, ", ") + "))"
}
