package model

// Coord represents a WGS84 [longitude, latitude] coordinate pair.
type Coord [2]float64

type NodeType string

const (
	NodeNRO NodeType = "NRO"
	NodeSRO NodeType = "SRO"
	NodePBO NodeType = "PBO"
)

type CableTier string

const (
	TierFeeder       CableTier = "FEEDER"
	TierDistribution CableTier = "DISTRIBUTION"
	TierDrop         CableTier = "DROP"
)

type BudgetStatus string

const (
	StatusPass     BudgetStatus = "PASS"
	StatusMarginal BudgetStatus = "MARGINAL"
	StatusFail     BudgetStatus = "FAIL"
)

type FTTHNode struct {
	ID            string   `json:"id"`
	Code          string   `json:"code"`
	Type          NodeType `json:"type"`
	Label         string   `json:"label"`
	ParentID      string   `json:"parentId,omitempty"`
	SplitterRatio string   `json:"splitterRatio,omitempty"`
	CapacityFO    int      `json:"capacityFo"`
	HomesServed   int      `json:"homesServed"`
	Coord         Coord    `json:"coord"`
	RoadNodeID    string   `json:"roadNodeId"`
}

type TelecomChamber struct {
	ID          string `json:"id"`
	Code        string `json:"code"`
	ChamberType string `json:"chamberType"`
	StreetName  string `json:"streetName"`
	Coord       Coord  `json:"coord"`
}

type FTTHCable struct {
	ID             string    `json:"id"`
	Code           string    `json:"code"`
	Tier           CableTier `json:"tier"`
	FromNodeID     string    `json:"fromNodeId"`
	ToNodeID       string    `json:"toNodeId"`
	FiberCount     int       `json:"fiberCount"`
	ActiveFibers   int       `json:"activeFibers"`
	DeploymentMode string    `json:"deploymentMode"` // UNDERGROUND or AERIAL
	LengthM        float64   `json:"lengthM"`
	Path           []Coord   `json:"path"`
}

type OpticalBudgetBreakdown struct {
	TotalDistanceKm   float64      `json:"totalDistanceKm"`
	FiberLoss1310dB   float64      `json:"fiberLoss1310Db"`
	FiberLoss1550dB   float64      `json:"fiberLoss1550Db"`
	SplitterLossdB    float64      `json:"splitterLossDb"`
	SpliceLossdB      float64      `json:"spliceLossDb"`
	ConnectorLossdB   float64      `json:"connectorLossDb"`
	TotalLoss1310dB   float64      `json:"totalLoss1310Db"`
	TotalLoss1550dB   float64      `json:"totalLoss1550Db"`
	MaxAlloweddB      float64      `json:"maxAllowedDb"`
	Margin1310dB      float64      `json:"margin1310Db"`
	OltTxPowerdBm     float64      `json:"oltTxPowerDbm"`
	OntRxPowerdBm     float64      `json:"ontRxPowerDbm"`
	Status            BudgetStatus `json:"status"`
}

type Building struct {
	ID            string                 `json:"id"`
	Name          string                 `json:"name"`
	Address       string                 `json:"address"`
	PBOID         string                 `json:"pboId"`
	SROID         string                 `json:"sroId"`
	Units         int                    `json:"units"`
	HeightM       float64                `json:"heightM"`
	IsCritical    bool                   `json:"isCritical"`
	CriticalLabel string                 `json:"criticalLabel,omitempty"`
	Centroid      Coord                  `json:"centroid"`
	Footprint     []Coord                `json:"footprint"`
	Budget        OpticalBudgetBreakdown `json:"budget"`
}

type PlanConfig struct {
	GponClass        string  `json:"gponClass"`        // "B+" (28 dB) or "C+" (32 dB)
	SplitterRatio    string  `json:"splitterRatio"`    // "1:32" or "1:64"
	SpareFiberPct    float64 `json:"spareFiberPct"`    // e.g. 20
	TrenchCostPerM   float64 `json:"trenchCostPerM"`   // EUR/m underground civil works
	AerialCostPerM   float64 `json:"aerialCostPerM"`   // EUR/m aerial
	AerialSharePct   float64 `json:"aerialSharePct"`   // 0..50% of drop/distribution
	SpliceCount      int     `json:"spliceCount"`      // default 6
	ConnectorCount   int     `json:"connectorCount"`   // default 4
}

type BOQItem struct {
	Category  string  `json:"category"`
	Item      string  `json:"item"`
	Quantity  float64 `json:"quantity"`
	Unit      string  `json:"unit"`
	UnitCost  float64 `json:"unitCostEur"`
	TotalCost float64 `json:"totalCostEur"`
}

type PlanSummary struct {
	TotalHomesPassed   int     `json:"totalHomesPassed"`
	TotalBuildings     int     `json:"totalBuildings"`
	TotalFeederM       float64 `json:"totalFeederM"`
	TotalDistributionM float64 `json:"totalDistributionM"`
	TotalDropM         float64 `json:"totalDropM"`
	TotalFiberKm       float64 `json:"totalFiberKm"`
	PassCount          int     `json:"passCount"`
	MarginalCount      int     `json:"marginalCount"`
	FailCount          int     `json:"failCount"`
	AvgLoss1310dB      float64 `json:"avgLoss1310Db"`
	MaxLoss1310dB      float64 `json:"maxLoss1310Db"`
	TotalCapexEur      float64 `json:"totalCapexEur"`
	CostPerHomePassed  float64 `json:"costPerHomePassedEur"`
}

type PlanResponse struct {
	District     string           `json:"district"`
	Config       PlanConfig       `json:"config"`
	Summary      PlanSummary      `json:"summary"`
	BOQ          []BOQItem        `json:"boq"`
	Nodes        []FTTHNode       `json:"nodes"`
	Chambers     []TelecomChamber `json:"chambers"`
	Cables       []FTTHCable      `json:"cables"`
	Buildings    []Building       `json:"buildings"`
	ComputeTimeMs float64         `json:"computeTimeMs"`
	EngineMode   string           `json:"engineMode"`
}

type OTDRTraceRequest struct {
	CableID   string     `json:"cableId"`
	DistanceM float64    `json:"distanceM"`
	Config    PlanConfig `json:"config"`
}

type OTDRSample struct {
	DistanceKm float64 `json:"distanceKm"`
	PowerdB    float64 `json:"powerDb"`
	EventLabel string  `json:"eventLabel,omitempty"`
}

type OTDRTraceResponse struct {
	CableID               string         `json:"cableId"`
	CableCode             string         `json:"cableCode"`
	CableTier             CableTier      `json:"cableTier"`
	FaultDistanceM        float64        `json:"faultDistanceM"`
	TotalSpanLengthM      float64        `json:"totalSpanLengthM"`
	FaultCoord            Coord          `json:"faultCoord"`
	NearestChamber        TelecomChamber `json:"nearestChamber"`
	DistanceToChamberM    float64        `json:"distanceToChamberM"`
	AffectedNodeIDs       []string       `json:"affectedNodeIds"`
	AffectedCableIDs      []string       `json:"affectedCableIds"`
	AffectedBuildingIDs   []string       `json:"affectedBuildingIds"`
	AffectedHomes         int            `json:"affectedHomes"`
	AffectedCriticalSites []string       `json:"affectedCriticalSites"`
	ProtectionRingActive  bool           `json:"protectionRingActive"`
	EstimatedRepairHours  float64        `json:"estimatedRepairHours"`
	TraceCurve            []OTDRSample   `json:"traceCurve"`
	ComputeTimeMs         float64        `json:"computeTimeMs"`
	EngineMode            string         `json:"engineMode"`
}

type MetricsResponse struct {
	EngineMode     string  `json:"engineMode"`
	TotalRequests  int64   `json:"totalRequests"`
	P50LatencyMs   float64 `json:"p50LatencyMs"`
	P95LatencyMs   float64 `json:"p95LatencyMs"`
	LastComputeMs  float64 `json:"lastComputeMs"`
	UptimeSeconds  int64   `json:"uptimeSeconds"`
}
