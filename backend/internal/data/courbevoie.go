package data

import (
	"fmt"
	"math"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

type RoadNode struct {
	ID    string
	Name  string
	Coord model.Coord
}

type RoadEdge struct {
	From string
	To   string
}

type BuildingSeed struct {
	ID            string
	Name          string
	Address       string
	PBOID         string
	Units         int
	HeightM       float64
	IsCritical    bool
	CriticalLabel string
	Centroid      model.Coord
	Footprint     []model.Coord
}

type DistrictDataset struct {
	Name      string
	RoadNodes map[string]RoadNode
	RoadEdges []RoadEdge
	Nodes     []model.FTTHNode
	Chambers  []model.TelecomChamber
	Buildings []BuildingSeed
}

// BuildCourbevoieDataset constructs a deterministic urban FTTH district in
// Courbevoie / La Défense (Hauts-de-Seine, France) using WGS84 [lon, lat].
func BuildCourbevoieDataset() DistrictDataset {
	cols := 7
	rows := 5

	baseLon := 2.2425
	baseLat := 48.8925
	stepLon := 0.0036 // ~265 m East-West at 48.89°N
	stepLat := 0.0024 // ~266 m North-South

	avenues := []string{
		"Bd de la Mission Marchand",
		"Av. Léonard de Vinci",
		"Rue de Bezons",
		"Av. Marceau",
		"Rue de Colombes",
		"Bd Saint-Denis",
		"Quai du Président Paul Doumer",
	}
	crossStreets := []string{
		"Rue de l'Alma",
		"Rue Baudin",
		"Av. de la République",
		"Rue Victor Hugo",
		"Av. Gambetta",
	}

	roadNodes := make(map[string]RoadNode, cols*rows)
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			id := fmt.Sprintf("R-%d-%d", r, c)
			// Subtle deterministic offset so street alignments feel organic
			jitterLon := math.Sin(float64(r*7+c)*1.3) * 0.00018
			jitterLat := math.Cos(float64(c*5+r)*1.1) * 0.00012
			lon := baseLon + float64(c)*stepLon + jitterLon
			lat := baseLat + float64(r)*stepLat + jitterLat
			roadNodes[id] = RoadNode{
				ID:    id,
				Name:  fmt.Sprintf("%s × %s", avenues[c], crossStreets[r]),
				Coord: model.Coord{round6(lon), round6(lat)},
			}
		}
	}

	var roadEdges []RoadEdge
	for r := 0; r < rows; r++ {
		for c := 0; c < cols; c++ {
			cur := fmt.Sprintf("R-%d-%d", r, c)
			if c+1 < cols {
				roadEdges = append(roadEdges, RoadEdge{From: cur, To: fmt.Sprintf("R-%d-%d", r, c+1)})
			}
			if r+1 < rows {
				roadEdges = append(roadEdges, RoadEdge{From: cur, To: fmt.Sprintf("R-%d-%d", r+1, c)})
			}
		}
	}

	// 1 NRO (Central Office / OLT) + 4 SRO (PM Street Cabinets) + 16 PBO (Drop Boxes)
	nodes := []model.FTTHNode{
		{
			ID:         "NRO-IDF-92A",
			Code:       "NRO-92026-A",
			Type:       model.NodeNRO,
			Label:      "NRO Courbevoie Central (OLT)",
			CapacityFO: 576,
			Coord:      roadNodes["R-2-0"].Coord,
			RoadNodeID: "R-2-0",
		},
		{
			ID:         "SRO-92-01",
			Code:       "PM-92026-001",
			Type:       model.NodeSRO,
			Label:      "SRO Faubourg de l'Arche",
			ParentID:   "NRO-IDF-92A",
			CapacityFO: 144,
			Coord:      roadNodes["R-3-2"].Coord,
			RoadNodeID: "R-3-2",
		},
		{
			ID:         "SRO-92-02",
			Code:       "PM-92026-002",
			Type:       model.NodeSRO,
			Label:      "SRO Coeur de Ville",
			ParentID:   "NRO-IDF-92A",
			CapacityFO: 144,
			Coord:      roadNodes["R-1-2"].Coord,
			RoadNodeID: "R-1-2",
		},
		{
			ID:         "SRO-92-03",
			Code:       "PM-92026-003",
			Type:       model.NodeSRO,
			Label:      "SRO Bécon-les-Bruyères",
			ParentID:   "NRO-IDF-92A",
			CapacityFO: 144,
			Coord:      roadNodes["R-3-5"].Coord,
			RoadNodeID: "R-3-5",
		},
		{
			ID:         "SRO-92-04",
			Code:       "PM-92026-004",
			Type:       model.NodeSRO,
			Label:      "SRO Quais de Seine",
			ParentID:   "NRO-IDF-92A",
			CapacityFO: 144,
			Coord:      roadNodes["R-1-5"].Coord,
			RoadNodeID: "R-1-5",
		},
	}

	type pboSpec struct {
		id       string
		parentID string
		roadID   string
		label    string
	}
	pboSpecs := []pboSpec{
		// SRO-92-01 (NW)
		{"PBO-01", "SRO-92-01", "R-4-1", "PBO Arche Nord"},
		{"PBO-02", "SRO-92-01", "R-4-2", "PBO Léonard de Vinci"},
		{"PBO-03", "SRO-92-01", "R-3-1", "PBO Mission Marchand"},
		{"PBO-04", "SRO-92-01", "R-4-3", "PBO Gambetta Ouest"},
		// SRO-92-02 (SW)
		{"PBO-05", "SRO-92-02", "R-0-1", "PBO Alma Sud"},
		{"PBO-06", "SRO-92-02", "R-0-2", "PBO Défense Est"},
		{"PBO-07", "SRO-92-02", "R-1-1", "PBO Baudin Ouest"},
		{"PBO-08", "SRO-92-02", "R-2-3", "PBO République Centre"},
		// SRO-92-03 (NE)
		{"PBO-09", "SRO-92-03", "R-4-4", "PBO Colombes Nord"},
		{"PBO-10", "SRO-92-03", "R-4-5", "PBO Bécon Gare"},
		{"PBO-11", "SRO-92-03", "R-4-6", "PBO Saint-Denis Nord"},
		{"PBO-12", "SRO-92-03", "R-3-6", "PBO Quai Doumer Nord"},
		// SRO-92-04 (SE)
		{"PBO-13", "SRO-92-04", "R-2-4", "PBO Marceau Est"},
		{"PBO-14", "SRO-92-04", "R-0-4", "PBO Alma Est"},
		{"PBO-15", "SRO-92-04", "R-0-5", "PBO Seine Sud"},
		{"PBO-16", "SRO-92-04", "R-1-6", "PBO Quai Doumer Sud"},
	}

	for i, p := range pboSpecs {
		nodes = append(nodes, model.FTTHNode{
			ID:         p.id,
			Code:       fmt.Sprintf("PBO-92026-%03d", i+1),
			Type:       model.NodePBO,
			Label:      p.label,
			ParentID:   p.parentID,
			CapacityFO: 12,
			Coord:      roadNodes[p.roadID].Coord,
			RoadNodeID: p.roadID,
		})
	}

	// Telecom Chambers (Chambres Télécom L2T / L3T) along major junctions
	chamberRoadIDs := []string{
		"R-2-0", "R-2-1", "R-2-2", "R-2-3", "R-2-4", "R-2-5", "R-2-6",
		"R-3-2", "R-3-3", "R-3-4", "R-3-5",
		"R-1-2", "R-1-3", "R-1-4", "R-1-5",
		"R-4-2", "R-4-5", "R-0-2",
	}
	chambers := make([]model.TelecomChamber, 0, len(chamberRoadIDs))
	for i, rid := range chamberRoadIDs {
		rn := roadNodes[rid]
		cType := "L2T"
		if i%3 == 0 {
			cType = "L3T"
		}
		chambers = append(chambers, model.TelecomChamber{
			ID:          fmt.Sprintf("CH-%02d", i+1),
			Code:        fmt.Sprintf("CH-92026-%03d", i+1),
			ChamberType: cType,
			StreetName:  rn.Name,
			Coord:       rn.Coord,
		})
	}

	// 112 realistic building footprints clustered around the 16 PBOs (7 per PBO)
	var buildings []BuildingSeed
	bIdx := 0
	for pIdx, p := range pboSpecs {
		center := roadNodes[p.roadID].Coord
		for k := 0; k < 7; k++ {
			bIdx++
			angle := float64(k)*(2*math.Pi/7.0) + float64(pIdx)*0.35
			radiusLon := 0.00055 + float64((k+pIdx)%3)*0.00032
			radiusLat := 0.00038 + float64((k+pIdx)%3)*0.00022
			cLon := center[0] + math.Cos(angle)*radiusLon
			cLat := center[1] + math.Sin(angle)*radiusLat

			w := 0.00024 + float64((bIdx%4))*0.00005
			h := 0.00016 + float64((bIdx%3))*0.00004
			footprint := []model.Coord{
				{round6(cLon - w/2), round6(cLat - h/2)},
				{round6(cLon + w/2), round6(cLat - h/2)},
				{round6(cLon + w/2), round6(cLat + h/2)},
				{round6(cLon - w/2), round6(cLat + h/2)},
				{round6(cLon - w/2), round6(cLat - h/2)},
			}

			units := 6 + (bIdx*5)%18
			heightM := 11.0 + float64((bIdx*7)%26)
			name := fmt.Sprintf("Résidence %s #%d", p.label[4:], k+1)
			address := fmt.Sprintf("%d %s", 10+bIdx*2, roadNodes[p.roadID].Name)
			isCritical := false
			criticalLabel := ""

			// Inject 2 high-priority SLA critical sites in distinct SRO zones
			if p.id == "PBO-10" && k == 2 {
				name = "Hôpital Franco-Britannique"
				isCritical = true
				criticalLabel = "Hospital / SLA Tier-1"
				units = 32
				heightM = 28.0
			} else if p.id == "PBO-16" && k == 4 {
				name = "5G Macro Site IDF-924"
				isCritical = true
				criticalLabel = "5G Backhaul Tower / SLA Tier-1"
				units = 12
				heightM = 42.0
			} else if p.id == "PBO-02" && k == 1 {
				name = "Campus Tech La Défense"
				isCritical = true
				criticalLabel = "Enterprise Fiber SLA"
				units = 28
				heightM = 36.0
			}

			buildings = append(buildings, BuildingSeed{
				ID:            fmt.Sprintf("BLD-%03d", bIdx),
				Name:          name,
				Address:       address,
				PBOID:         p.id,
				Units:         units,
				HeightM:       heightM,
				IsCritical:    isCritical,
				CriticalLabel: criticalLabel,
				Centroid:      model.Coord{round6(cLon), round6(cLat)},
				Footprint:     footprint,
			})
		}
	}

	return DistrictDataset{
		Name:      "Courbevoie / La Défense — FTTH Zone 92026",
		RoadNodes: roadNodes,
		RoadEdges: roadEdges,
		Nodes:     nodes,
		Chambers:  chambers,
		Buildings: buildings,
	}
}

func round6(v float64) float64 {
	return math.Round(v*1e6) / 1e6
}
