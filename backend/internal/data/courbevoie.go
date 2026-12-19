package data

import (
	_ "embed"
	"encoding/json"
	"fmt"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

//go:embed courbevoie_real.json
var courbevoieRealJSON []byte

type RoadNode struct {
	ID    string      `json:"ID"`
	Name  string      `json:"Name"`
	Coord model.Coord `json:"Coord"`
}

type RoadEdge struct {
	From string `json:"From"`
	To   string `json:"To"`
}

type BuildingSeed struct {
	ID            string        `json:"ID"`
	Name          string        `json:"Name"`
	Address       string        `json:"Address"`
	PBOID         string        `json:"PBOID"`
	Units         int           `json:"Units"`
	HeightM       float64       `json:"HeightM"`
	IsCritical    bool          `json:"IsCritical"`
	CriticalLabel string        `json:"CriticalLabel"`
	Centroid      model.Coord   `json:"Centroid"`
	Footprint     []model.Coord `json:"Footprint"`
}

type DistrictDataset struct {
	Name      string                 `json:"Name"`
	RoadNodes map[string]RoadNode    `json:"RoadNodes"`
	RoadEdges []RoadEdge             `json:"RoadEdges"`
	Nodes     []model.FTTHNode       `json:"Nodes"`
	Chambers  []model.TelecomChamber `json:"Chambers"`
	Buildings []BuildingSeed         `json:"Buildings"`
}

// BuildCourbevoieDataset loads the real French open-data FTTH district for
// Courbevoie (INSEE 92026): CSTB BDNB buildings, MagOSM/OSM Orange NRO,
// and IGN Géoplateforme BD TOPO v3 road network.
func BuildCourbevoieDataset() DistrictDataset {
	var ds DistrictDataset
	if err := json.Unmarshal(courbevoieRealJSON, &ds); err != nil {
		panic(fmt.Sprintf("failed to parse embedded courbevoie_real.json: %v", err))
	}
	return ds
}
