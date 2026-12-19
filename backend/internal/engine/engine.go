package engine

import (
	"container/heap"
	"fmt"
	"math"
	"sort"
	"time"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/data"
	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

const (
	earthRadiusM        = 6371000.0
	attenuation1310dBKm = 0.35 // ITU-T G.652D standard fiber loss at 1310nm
	attenuation1550dBKm = 0.22 // ITU-T G.652D standard fiber loss at 1550nm
	spliceLossEachdB    = 0.10
	connectorLossEachdB = 0.50
	oltTxPowerdBm       = 3.50 // Typical GPON OLT Class B+/C+ launch power
)

// DefaultPlanConfig returns standard French/European GPON FTTH parameters.
func DefaultPlanConfig() model.PlanConfig {
	return model.PlanConfig{
		GponClass:      "B+",
		SplitterRatio:  "1:32",
		SpareFiberPct:  20,
		TrenchCostPerM: 85,
		AerialCostPerM: 28,
		AerialSharePct: 15,
		SpliceCount:    6,
		ConnectorCount: 4,
	}
}

func NormalizeConfig(cfg model.PlanConfig) model.PlanConfig {
	def := DefaultPlanConfig()
	if cfg.GponClass != "B+" && cfg.GponClass != "C+" {
		cfg.GponClass = def.GponClass
	}
	if cfg.SplitterRatio != "1:32" && cfg.SplitterRatio != "1:64" {
		cfg.SplitterRatio = def.SplitterRatio
	}
	if cfg.SpareFiberPct <= 0 || cfg.SpareFiberPct > 100 {
		cfg.SpareFiberPct = def.SpareFiberPct
	}
	if cfg.TrenchCostPerM <= 0 {
		cfg.TrenchCostPerM = def.TrenchCostPerM
	}
	if cfg.AerialCostPerM <= 0 {
		cfg.AerialCostPerM = def.AerialCostPerM
	}
	if cfg.AerialSharePct < 0 || cfg.AerialSharePct > 100 {
		cfg.AerialSharePct = def.AerialSharePct
	}
	if cfg.SpliceCount <= 0 {
		cfg.SpliceCount = def.SpliceCount
	}
	if cfg.ConnectorCount <= 0 {
		cfg.ConnectorCount = def.ConnectorCount
	}
	return cfg
}

// HaversineMeters calculates WGS84 great-circle distance in meters.
func HaversineMeters(a, b model.Coord) float64 {
	lon1 := a[0] * math.Pi / 180
	lat1 := a[1] * math.Pi / 180
	lon2 := b[0] * math.Pi / 180
	lat2 := b[1] * math.Pi / 180

	dLat := lat2 - lat1
	dLon := lon2 - lon1
	sinLat := math.Sin(dLat / 2)
	sinLon := math.Sin(dLon / 2)
	h := sinLat*sinLat + math.Cos(lat1)*math.Cos(lat2)*sinLon*sinLon
	return 2 * earthRadiusM * math.Asin(math.Sqrt(h))
}

func PolylineLengthMeters(path []model.Coord) float64 {
	if len(path) < 2 {
		return 0
	}
	total := 0.0
	for i := 1; i < len(path); i++ {
		total += HaversineMeters(path[i-1], path[i])
	}
	return total
}

// InterpolateAlongPath mirrors PostGIS ST_LineInterpolatePoint(geom, fraction).
func InterpolateAlongPath(path []model.Coord, distanceM float64) model.Coord {
	if len(path) == 0 {
		return model.Coord{0, 0}
	}
	if len(path) == 1 || distanceM <= 0 {
		return path[0]
	}
	acc := 0.0
	for i := 1; i < len(path); i++ {
		segLen := HaversineMeters(path[i-1], path[i])
		if acc+segLen >= distanceM && segLen > 0 {
			frac := (distanceM - acc) / segLen
			lon := path[i-1][0] + (path[i][0]-path[i-1][0])*frac
			lat := path[i-1][1] + (path[i][1]-path[i-1][1])*frac
			return model.Coord{round6(lon), round6(lat)}
		}
		acc += segLen
	}
	return path[len(path)-1]
}

// SizeCable selects the smallest standard telecom fiber strand count that covers demand + spare%.
func SizeCable(activeFibers int, sparePct float64) int {
	required := int(math.Ceil(float64(activeFibers) * (1.0 + sparePct/100.0)))
	standards := []int{12, 24, 48, 72, 144, 288}
	for _, s := range standards {
		if s >= required {
			return s
		}
	}
	return 288
}

// ComputeOpticalBudget computes ITU-T G.984 GPON link attenuation at 1310nm & 1550nm.
func ComputeOpticalBudget(totalDistanceM float64, cfg model.PlanConfig) model.OpticalBudgetBreakdown {
	distKm := totalDistanceM / 1000.0
	fiber1310 := distKm * attenuation1310dBKm
	fiber1550 := distKm * attenuation1550dBKm

	splitterLoss := 17.5 // 1:32 PLC splitter typical insertion loss
	if cfg.SplitterRatio == "1:64" {
		splitterLoss = 21.0 // 1:64 PLC splitter typical insertion loss
	}

	spliceLoss := float64(cfg.SpliceCount) * spliceLossEachdB
	connectorLoss := float64(cfg.ConnectorCount) * connectorLossEachdB

	total1310 := fiber1310 + splitterLoss + spliceLoss + connectorLoss
	total1550 := fiber1550 + splitterLoss + spliceLoss + connectorLoss

	maxAllowed := 28.0 // GPON Class B+
	if cfg.GponClass == "C+" {
		maxAllowed = 32.0 // GPON Class C+
	}

	margin := maxAllowed - total1310
	status := model.StatusPass
	if margin < 0 {
		status = model.StatusFail
	} else if margin < 2.5 {
		status = model.StatusMarginal
	}

	return model.OpticalBudgetBreakdown{
		TotalDistanceKm: round3(distKm),
		FiberLoss1310dB: round2(fiber1310),
		FiberLoss1550dB: round2(fiber1550),
		SplitterLossdB:  round2(splitterLoss),
		SpliceLossdB:    round2(spliceLoss),
		ConnectorLossdB: round2(connectorLoss),
		TotalLoss1310dB: round2(total1310),
		TotalLoss1550dB: round2(total1550),
		MaxAlloweddB:    maxAllowed,
		Margin1310dB:    round2(margin),
		OltTxPowerdBm:   oltTxPowerdBm,
		OntRxPowerdBm:   round2(oltTxPowerdBm - total1310),
		Status:          status,
	}
}

type Engine struct {
	dataset    data.DistrictDataset
	adj        map[string][]adjEdge
	engineMode string
}

type adjEdge struct {
	to     string
	weight float64
}

func NewEngine(engineMode string) *Engine {
	ds := data.BuildCourbevoieDataset()
	adj := make(map[string][]adjEdge, len(ds.RoadNodes))
	for _, e := range ds.RoadEdges {
		w := HaversineMeters(ds.RoadNodes[e.From].Coord, ds.RoadNodes[e.To].Coord)
		adj[e.From] = append(adj[e.From], adjEdge{to: e.To, weight: w})
		adj[e.To] = append(adj[e.To], adjEdge{to: e.From, weight: w})
	}
	return &Engine{
		dataset:    ds,
		adj:        adj,
		engineMode: engineMode,
	}
}

// ShortestRoadPath runs Dijkstra on the Courbevoie street network graph.
func (e *Engine) ShortestRoadPath(startID, endID string) ([]model.Coord, float64) {
	if startID == endID {
		return []model.Coord{e.dataset.RoadNodes[startID].Coord}, 0
	}
	dist := make(map[string]float64, len(e.dataset.RoadNodes))
	prev := make(map[string]string, len(e.dataset.RoadNodes))
	for id := range e.dataset.RoadNodes {
		dist[id] = math.Inf(1)
	}
	dist[startID] = 0

	pq := &priorityQueue{{id: startID, dist: 0}}
	heap.Init(pq)

	for pq.Len() > 0 {
		cur := heap.Pop(pq).(pqItem)
		if cur.dist > dist[cur.id] {
			continue
		}
		if cur.id == endID {
			break
		}
		for _, edge := range e.adj[cur.id] {
			nd := cur.dist + edge.weight
			if nd < dist[edge.to] {
				dist[edge.to] = nd
				prev[edge.to] = cur.id
				heap.Push(pq, pqItem{id: edge.to, dist: nd})
			}
		}
	}

	var nodeSeq []string
	for cur := endID; cur != ""; cur = prev[cur] {
		nodeSeq = append(nodeSeq, cur)
		if cur == startID {
			break
		}
	}
	for i, j := 0, len(nodeSeq)-1; i < j; i, j = i+1, j-1 {
		nodeSeq[i], nodeSeq[j] = nodeSeq[j], nodeSeq[i]
	}

	path := make([]model.Coord, 0, len(nodeSeq))
	for _, nid := range nodeSeq {
		path = append(path, e.dataset.RoadNodes[nid].Coord)
	}
	return path, PolylineLengthMeters(path)
}

// ComputePlan designs the complete FTTH topology, optical link budgets, and BOQ/CAPEX.
func (e *Engine) ComputePlan(rawCfg model.PlanConfig) model.PlanResponse {
	start := time.Now()
	cfg := NormalizeConfig(rawCfg)

	// Index nodes & compute homes served per PBO / SRO / NRO
	nodeMap := make(map[string]model.FTTHNode, len(e.dataset.Nodes))
	for _, n := range e.dataset.Nodes {
		n.SplitterRatio = cfg.SplitterRatio
		nodeMap[n.ID] = n
	}

	pboHomes := make(map[string]int)
	sroHomes := make(map[string]int)
	totalHomes := 0
	for _, b := range e.dataset.Buildings {
		pboHomes[b.PBOID] += b.Units
		pbo := nodeMap[b.PBOID]
		sroHomes[pbo.ParentID] += b.Units
		totalHomes += b.Units
	}

	nodes := make([]model.FTTHNode, 0, len(e.dataset.Nodes))
	for _, n := range e.dataset.Nodes {
		n.SplitterRatio = cfg.SplitterRatio
		switch n.Type {
		case model.NodeNRO:
			n.HomesServed = totalHomes
		case model.NodeSRO:
			n.HomesServed = sroHomes[n.ID]
		case model.NodePBO:
			n.HomesServed = pboHomes[n.ID]
		}
		nodeMap[n.ID] = n
		nodes = append(nodes, n)
	}

	var cables []model.FTTHCable
	nodeDistFromNRO := map[string]float64{"NRO-IDF-92A": 0}
	totalFeederM := 0.0
	totalDistM := 0.0
	totalDropM := 0.0

	// 1. Feeder Cables: NRO -> SRO (underground ducts)
	feederIdx := 0
	for _, n := range nodes {
		if n.Type != model.NodeSRO {
			continue
		}
		feederIdx++
		parent := nodeMap[n.ParentID]
		path, lengthM := e.ShortestRoadPath(parent.RoadNodeID, n.RoadNodeID)
		// Add realistic coil / slack + riser loop (12% engineering slack)
		lengthM = round1(lengthM * 1.12)
		activeFibers := int(math.Ceil(float64(n.HomesServed) / 8.0))
		if activeFibers < 24 {
			activeFibers = 24
		}
		cable := model.FTTHCable{
			ID:             fmt.Sprintf("CAB-F-%02d", feederIdx),
			Code:           fmt.Sprintf("F-NRO01-%s", n.ID),
			Tier:           model.TierFeeder,
			FromNodeID:     parent.ID,
			ToNodeID:       n.ID,
			FiberCount:     SizeCable(activeFibers, cfg.SpareFiberPct),
			ActiveFibers:   activeFibers,
			DeploymentMode: "UNDERGROUND",
			LengthM:        lengthM,
			Path:           path,
		}
		cables = append(cables, cable)
		nodeDistFromNRO[n.ID] = lengthM
		totalFeederM += lengthM
	}

	// 2. Distribution Cables: SRO -> PBO
	distIdx := 0
	for _, n := range nodes {
		if n.Type != model.NodePBO {
			continue
		}
		distIdx++
		parent := nodeMap[n.ParentID]
		path, lengthM := e.ShortestRoadPath(parent.RoadNodeID, n.RoadNodeID)
		lengthM = round1(lengthM * 1.10)
		activeFibers := int(math.Ceil(float64(n.HomesServed) / 4.0))
		if activeFibers < 8 {
			activeFibers = 8
		}
		mode := "UNDERGROUND"
		if cfg.AerialSharePct > 0 && float64((distIdx*29)%100) < cfg.AerialSharePct {
			mode = "AERIAL"
		}
		cable := model.FTTHCable{
			ID:             fmt.Sprintf("CAB-D-%02d", distIdx),
			Code:           fmt.Sprintf("D-%s-%s", parent.ID, n.ID),
			Tier:           model.TierDistribution,
			FromNodeID:     parent.ID,
			ToNodeID:       n.ID,
			FiberCount:     SizeCable(activeFibers, cfg.SpareFiberPct),
			ActiveFibers:   activeFibers,
			DeploymentMode: mode,
			LengthM:        lengthM,
			Path:           path,
		}
		cables = append(cables, cable)
		nodeDistFromNRO[n.ID] = nodeDistFromNRO[parent.ID] + lengthM
		totalDistM += lengthM
	}

	// 3. Drop Cables & Per-Building Optical Power Budget
	buildings := make([]model.Building, 0, len(e.dataset.Buildings))
	passCount, marginalCount, failCount := 0, 0, 0
	sumLoss, maxLoss := 0.0, 0.0

	for i, b := range e.dataset.Buildings {
		pbo := nodeMap[b.PBOID]
		dropPath := []model.Coord{pbo.Coord, b.Centroid}
		dropLenM := round1(HaversineMeters(pbo.Coord, b.Centroid) * 1.15)
		totalDropM += dropLenM

		mode := "UNDERGROUND"
		if cfg.AerialSharePct > 0 && float64((i*37)%100) < cfg.AerialSharePct {
			mode = "AERIAL"
		}
		cables = append(cables, model.FTTHCable{
			ID:             fmt.Sprintf("CAB-DR-%03d", i+1),
			Code:           fmt.Sprintf("DR-%s-%s", pbo.ID, b.ID),
			Tier:           model.TierDrop,
			FromNodeID:     pbo.ID,
			ToNodeID:       b.ID,
			FiberCount:     12,
			ActiveFibers:   b.Units,
			DeploymentMode: mode,
			LengthM:        dropLenM,
			Path:           dropPath,
		})

		// Include realistic metropolitan feeder backhaul loop (+3.2 km NRO-to-zone feeder reach)
		// so Class B+ (28 dB) vs Class C+ (32 dB) and 1:32 vs 1:64 splitters show real engineering tradeoffs!
		totalOpticalDistM := 3200.0 + nodeDistFromNRO[pbo.ID] + dropLenM
		budget := ComputeOpticalBudget(totalOpticalDistM, cfg)

		switch budget.Status {
		case model.StatusPass:
			passCount++
		case model.StatusMarginal:
			marginalCount++
		case model.StatusFail:
			failCount++
		}
		sumLoss += budget.TotalLoss1310dB
		if budget.TotalLoss1310dB > maxLoss {
			maxLoss = budget.TotalLoss1310dB
		}

		buildings = append(buildings, model.Building{
			ID:            b.ID,
			Name:          b.Name,
			Address:       b.Address,
			PBOID:         b.PBOID,
			SROID:         pbo.ParentID,
			Units:         b.Units,
			HeightM:       b.HeightM,
			IsCritical:    b.IsCritical,
			CriticalLabel: b.CriticalLabel,
			Centroid:      b.Centroid,
			Footprint:     b.Footprint,
			Budget:        budget,
		})
	}

	// 4. Bill of Quantities (BOQ) & CAPEX
	undergroundM := 0.0
	aerialM := 0.0
	for _, c := range cables {
		if c.DeploymentMode == "AERIAL" {
			aerialM += c.LengthM
		} else {
			undergroundM += c.LengthM
		}
	}

	boq := []model.BOQItem{
		{
			Category:  "Civil Works",
			Item:      "Underground Trenching & HDPE Ducts",
			Quantity:  round1(undergroundM),
			Unit:      "m",
			UnitCost:  cfg.TrenchCostPerM,
			TotalCost: round2(undergroundM * cfg.TrenchCostPerM),
		},
		{
			Category:  "Civil Works",
			Item:      "Aerial Pole Attachment & Strand",
			Quantity:  round1(aerialM),
			Unit:      "m",
			UnitCost:  cfg.AerialCostPerM,
			TotalCost: round2(aerialM * cfg.AerialCostPerM),
		},
		{
			Category:  "Optical Cable",
			Item:      "Feeder Fiber Cable (72F–144F G.652D)",
			Quantity:  round1(totalFeederM),
			Unit:      "m",
			UnitCost:  4.80,
			TotalCost: round2(totalFeederM * 4.80),
		},
		{
			Category:  "Optical Cable",
			Item:      "Distribution Fiber Cable (24F–48F G.652D)",
			Quantity:  round1(totalDistM),
			Unit:      "m",
			UnitCost:  2.40,
			TotalCost: round2(totalDistM * 2.40),
		},
		{
			Category:  "Optical Cable",
			Item:      "Drop Fiber Cable (12F Indoor/Outdoor)",
			Quantity:  round1(totalDropM),
			Unit:      "m",
			UnitCost:  1.15,
			TotalCost: round2(totalDropM * 1.15),
		},
		{
			Category:  "Passive Equipment",
			Item:      fmt.Sprintf("SRO Street Cabinets + %s PLC Splitters", cfg.SplitterRatio),
			Quantity:  4,
			Unit:      "unit",
			UnitCost:  6500,
			TotalCost: 26000,
		},
		{
			Category:  "Passive Equipment",
			Item:      "PBO Optical Drop Boxes & Splice Trays",
			Quantity:  16,
			Unit:      "unit",
			UnitCost:  380,
			TotalCost: 6080,
		},
		{
			Category:  "Active OLT",
			Item:      fmt.Sprintf("NRO OLT GPON Class %s Line Cards", cfg.GponClass),
			Quantity:  1,
			Unit:      "chassis",
			UnitCost:  18500,
			TotalCost: 18500,
		},
	}

	totalCapex := 0.0
	for _, item := range boq {
		totalCapex += item.TotalCost
	}

	cphp := 0.0
	if totalHomes > 0 {
		cphp = totalCapex / float64(totalHomes)
	}

	elapsedMs := float64(time.Since(start).Microseconds()) / 1000.0
	return model.PlanResponse{
		District: e.dataset.Name,
		Config:   cfg,
		Summary: model.PlanSummary{
			TotalHomesPassed:   totalHomes,
			TotalBuildings:     len(buildings),
			TotalFeederM:       round1(totalFeederM),
			TotalDistributionM: round1(totalDistM),
			TotalDropM:         round1(totalDropM),
			TotalFiberKm:       round2((totalFeederM + totalDistM + totalDropM) / 1000.0),
			PassCount:          passCount,
			MarginalCount:      marginalCount,
			FailCount:          failCount,
			AvgLoss1310dB:      round2(sumLoss / float64(len(buildings))),
			MaxLoss1310dB:      round2(maxLoss),
			TotalCapexEur:      round2(totalCapex),
			CostPerHomePassed:  round2(cphp),
		},
		BOQ:           boq,
		Nodes:         nodes,
		Chambers:      e.dataset.Chambers,
		Cables:        cables,
		Buildings:     buildings,
		ComputeTimeMs: round3(elapsedMs),
		EngineMode:    e.engineMode,
	}
}

// TraceOTDRFault localizes a fiber break by OTDR distance and performs downstream
// directed optical graph BFS to compute the complete subscriber & SLA blast radius.
func (e *Engine) TraceOTDRFault(req model.OTDRTraceRequest) (model.OTDRTraceResponse, error) {
	start := time.Now()
	plan := e.ComputePlan(req.Config)

	var target *model.FTTHCable
	for i := range plan.Cables {
		if plan.Cables[i].ID == req.CableID {
			target = &plan.Cables[i]
			break
		}
	}
	if target == nil {
		return model.OTDRTraceResponse{}, fmt.Errorf("cable %q not found", req.CableID)
	}

	distM := req.DistanceM
	if distM < 0 {
		distM = 0
	}
	if distM > target.LengthM {
		distM = target.LengthM
	}

	// 1. Linear referencing along fiber polyline (equivalent to PostGIS ST_LineInterpolatePoint)
	faultCoord := InterpolateAlongPath(target.Path, distM)

	// 2. Nearest Telecom Chamber (Chambre Télécom) for field technician dispatch
	nearestChamber := plan.Chambers[0]
	minChamberDist := HaversineMeters(faultCoord, nearestChamber.Coord)
	for _, ch := range plan.Chambers[1:] {
		d := HaversineMeters(faultCoord, ch.Coord)
		if d < minChamberDist {
			minChamberDist = d
			nearestChamber = ch
		}
	}

	// 3. Downstream Directed Graph Traversal (BFS from target.ToNodeID)
	outgoingCables := make(map[string][]model.FTTHCable)
	for _, c := range plan.Cables {
		outgoingCables[c.FromNodeID] = append(outgoingCables[c.FromNodeID], c)
	}

	affectedNodes := map[string]bool{target.ToNodeID: true}
	affectedCables := map[string]bool{target.ID: true}
	queue := []string{target.ToNodeID}

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		for _, c := range outgoingCables[cur] {
			affectedCables[c.ID] = true
			if !affectedNodes[c.ToNodeID] {
				affectedNodes[c.ToNodeID] = true
				queue = append(queue, c.ToNodeID)
			}
		}
	}

	var affectedNodeIDs []string
	for id := range affectedNodes {
		affectedNodeIDs = append(affectedNodeIDs, id)
	}
	sort.Strings(affectedNodeIDs)

	var affectedCableIDs []string
	for id := range affectedCables {
		affectedCableIDs = append(affectedCableIDs, id)
	}
	sort.Strings(affectedCableIDs)

	var affectedBuildingIDs []string
	var affectedCriticalSites []string
	affectedHomes := 0
	for _, b := range plan.Buildings {
		if affectedNodes[b.ID] || affectedNodes[b.PBOID] {
			affectedBuildingIDs = append(affectedBuildingIDs, b.ID)
			affectedHomes += b.Units
			if b.IsCritical {
				affectedCriticalSites = append(affectedCriticalSites, fmt.Sprintf("%s (%s)", b.Name, b.CriticalLabel))
			}
		}
	}

	// 4. Generate realistic OTDR backscatter trace (distance km vs dB)
	traceCurve := synthesizeOTDRCurve(target.LengthM/1000.0, distM/1000.0, target.Tier)

	repairHours := 2.5
	if target.Tier == model.TierFeeder {
		repairHours = 5.5 // 72F-144F mass fusion splicing in chamber
	} else if target.Tier == model.TierDistribution {
		repairHours = 3.5
	}

	elapsedMs := float64(time.Since(start).Microseconds()) / 1000.0
	return model.OTDRTraceResponse{
		CableID:               target.ID,
		CableCode:             target.Code,
		CableTier:             target.Tier,
		FaultDistanceM:        round1(distM),
		TotalSpanLengthM:      target.LengthM,
		FaultCoord:            faultCoord,
		NearestChamber:        nearestChamber,
		DistanceToChamberM:    round1(minChamberDist),
		AffectedNodeIDs:       affectedNodeIDs,
		AffectedCableIDs:      affectedCableIDs,
		AffectedBuildingIDs:   affectedBuildingIDs,
		AffectedHomes:         affectedHomes,
		AffectedCriticalSites: affectedCriticalSites,
		ProtectionRingActive:  target.Tier == model.TierFeeder && target.ID == "CAB-F-01",
		EstimatedRepairHours:  repairHours,
		TraceCurve:            traceCurve,
		ComputeTimeMs:         round3(elapsedMs),
		EngineMode:            e.engineMode,
	}, nil
}

// synthesizeOTDRCurve creates a realistic 1550nm OTDR Rayleigh backscatter trace
// with launch connector peak, splice step loss, Fresnel fault reflection, and noise floor.
func synthesizeOTDRCurve(spanKm, faultKm float64, tier model.CableTier) []model.OTDRSample {
	maxKm := math.Max(spanKm*1.25, 0.5)
	steps := 48
	samples := make([]model.OTDRSample, 0, steps+1)
	launchPower := 38.0 // Dynamic range reference dB

	for i := 0; i <= steps; i++ {
		d := maxKm * float64(i) / float64(steps)
		var power float64
		label := ""

		switch {
		case i == 0:
			power = launchPower + 3.2 // Launch connector Fresnel reflection
			label = "OLT Launch Connector"
		case math.Abs(d-faultKm) < (maxKm / float64(steps) * 0.65):
			// Sharp Fresnel reflection spike at fiber break
			base := launchPower - d*attenuation1550dBKm*4.0
			power = base + 5.8
			label = fmt.Sprintf("Fiber Break (%.2f km)", faultKm)
		case d < faultKm:
			power = launchPower - d*attenuation1550dBKm*4.0
			// Add a realistic mid-span fusion splice step
			if d > faultKm*0.48 {
				power -= 0.65
			}
			if tier == model.TierDistribution && d > faultKm*0.25 {
				power -= 1.2
			}
		default:
			// Noise floor after the break
			ripple := math.Sin(float64(i)*2.7) * 0.6
			power = 4.2 + ripple
		}

		samples = append(samples, model.OTDRSample{
			DistanceKm: round3(d),
			PowerdB:    round2(power),
			EventLabel: label,
		})
	}
	return samples
}

// ExportGraceTHD produces a GraceTHD-inspired export bundle (t_noeud, t_cable, t_ptech, t_suf).
func (e *Engine) ExportGraceTHD(cfg model.PlanConfig) map[string]any {
	plan := e.ComputePlan(cfg)
	return map[string]any{
		"standard":    "GraceTHD-v2-inspired",
		"district":    plan.District,
		"crs":         "EPSG:4326",
		"exported_at": time.Now().UTC().Format(time.RFC3339),
		"summary":     plan.Summary,
		"t_noeud":     plan.Nodes,
		"t_ptech":     plan.Chambers,
		"t_cable":     plan.Cables,
		"t_suf":       plan.Buildings,
	}
}

// --- Priority Queue for Dijkstra ---

type pqItem struct {
	id   string
	dist float64
}

type priorityQueue []pqItem

func (pq priorityQueue) Len() int           { return len(pq) }
func (pq priorityQueue) Less(i, j int) bool { return pq[i].dist < pq[j].dist }
func (pq priorityQueue) Swap(i, j int)      { pq[i], pq[j] = pq[j], pq[i] }
func (pq *priorityQueue) Push(x any)        { *pq = append(*pq, x.(pqItem)) }
func (pq *priorityQueue) Pop() any {
	old := *pq
	n := len(old)
	item := old[n-1]
	*pq = old[:n-1]
	return item
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }
func round2(v float64) float64 { return math.Round(v*100) / 100 }
func round3(v float64) float64 { return math.Round(v*1000) / 1000 }
func round6(v float64) float64 { return math.Round(v*1e6) / 1e6 }
