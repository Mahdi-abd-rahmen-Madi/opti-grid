package main

import (
	"encoding/json"
	"log"
	"os"
	"path/filepath"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/engine"
	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

type staticBuilding struct {
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Address       string        `json:"address"`
	PBOID         string        `json:"pboId"`
	SROID         string        `json:"sroId"`
	Units         int           `json:"units"`
	HeightM       float64       `json:"heightM"`
	IsCritical    bool          `json:"isCritical,omitempty"`
	CriticalLabel string        `json:"criticalLabel,omitempty"`
	Centroid      model.Coord   `json:"centroid"`
	Footprint     []model.Coord `json:"footprint"`
}

type staticDataset struct {
	District    string                 `json:"district"`
	Nodes       []model.FTTHNode       `json:"nodes"`
	Chambers    []model.TelecomChamber `json:"chambers"`
	TrunkCables []model.FTTHCable      `json:"trunkCables"`
	Buildings   []staticBuilding       `json:"buildings"`
}

func main() {
	eng := engine.NewEngine("static-export")
	plan := eng.ComputePlan(engine.DefaultPlanConfig())

	var trunks []model.FTTHCable
	for _, c := range plan.Cables {
		if c.Tier == model.TierFeeder || c.Tier == model.TierDistribution {
			trunks = append(trunks, c)
		}
	}

	bldgs := make([]staticBuilding, 0, len(plan.Buildings))
	for _, b := range plan.Buildings {
		bldgs = append(bldgs, staticBuilding{
			ID:            b.ID,
			Name:          b.Name,
			Address:       b.Address,
			PBOID:         b.PBOID,
			SROID:         b.SROID,
			Units:         b.Units,
			HeightM:       b.HeightM,
			IsCritical:    b.IsCritical,
			CriticalLabel: b.CriticalLabel,
			Centroid:      b.Centroid,
			Footprint:     b.Footprint,
		})
	}

	out := staticDataset{
		District:    plan.District,
		Nodes:       plan.Nodes,
		Chambers:    plan.Chambers,
		TrunkCables: trunks,
		Buildings:   bldgs,
	}

	outPath := filepath.Join("..", "frontend", "public", "data", "courbevoie_static.json")
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		log.Fatalf("mkdir failed: %v", err)
	}
	f, err := os.Create(outPath)
	if err != nil {
		log.Fatalf("create failed: %v", err)
	}
	defer f.Close()

	if err := json.NewEncoder(f).Encode(out); err != nil {
		log.Fatalf("encode failed: %v", err)
	}
	info, _ := f.Stat()
	log.Printf("Exported %s (%d KB): %d nodes, %d chambers, %d trunk cables, %d buildings",
		outPath, info.Size()/1024, len(out.Nodes), len(out.Chambers), len(out.TrunkCables), len(out.Buildings))
}
