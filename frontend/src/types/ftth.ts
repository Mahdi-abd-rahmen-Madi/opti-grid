export type Coord = [number, number]; // [lon, lat] WGS84

export type NodeType = 'NRO' | 'SRO' | 'PBO';
export type CableTier = 'FEEDER' | 'DISTRIBUTION' | 'DROP';
export type BudgetStatus = 'PASS' | 'MARGINAL' | 'FAIL';

export interface FTTHNode {
  id: string;
  code: string;
  type: NodeType;
  label: string;
  parentId?: string;
  splitterRatio?: string;
  capacityFo: number;
  homesServed: number;
  coord: Coord;
  roadNodeId: string;
}

export interface TelecomChamber {
  id: string;
  code: string;
  chamberType: string;
  streetName: string;
  coord: Coord;
}

export interface FTTHCable {
  id: string;
  code: string;
  tier: CableTier;
  fromNodeId: string;
  toNodeId: string;
  fiberCount: number;
  activeFibers: number;
  deploymentMode: 'UNDERGROUND' | 'AERIAL';
  lengthM: number;
  path: Coord[];
}

export interface OpticalBudgetBreakdown {
  totalDistanceKm: number;
  fiberLoss1310Db: number;
  fiberLoss1550Db: number;
  splitterLossDb: number;
  spliceLossDb: number;
  connectorLossDb: number;
  totalLoss1310Db: number;
  totalLoss1550Db: number;
  maxAllowedDb: number;
  margin1310Db: number;
  oltTxPowerDbm: number;
  ontRxPowerDbm: number;
  status: BudgetStatus;
}

export interface Building {
  id: string;
  name: string;
  address: string;
  pboId: string;
  sroId: string;
  units: number;
  heightM: number;
  isCritical: boolean;
  criticalLabel?: string;
  centroid: Coord;
  footprint: Coord[];
  budget: OpticalBudgetBreakdown;
}

export interface PlanConfig {
  gponClass: 'B+' | 'C+';
  splitterRatio: '1:32' | '1:64';
  spareFiberPct: number;
  trenchCostPerM: number;
  aerialCostPerM: number;
  aerialSharePct: number;
  spliceCount: number;
  connectorCount: number;
}

export interface BOQItem {
  category: string;
  item: string;
  quantity: number;
  unit: string;
  unitCostEur: number;
  totalCostEur: number;
}

export interface PlanSummary {
  totalHomesPassed: number;
  totalBuildings: number;
  totalFeederM: number;
  totalDistributionM: number;
  totalDropM: number;
  totalFiberKm: number;
  passCount: number;
  marginalCount: number;
  failCount: number;
  avgLoss1310Db: number;
  maxLoss1310Db: number;
  totalCapexEur: number;
  costPerHomePassedEur: number;
}

export interface PlanResponse {
  district: string;
  config: PlanConfig;
  summary: PlanSummary;
  boq: BOQItem[];
  nodes: FTTHNode[];
  chambers: TelecomChamber[];
  cables: FTTHCable[];
  buildings: Building[];
  computeTimeMs: number;
  engineMode: string;
}

export interface OTDRSample {
  distanceKm: number;
  powerDb: number;
  eventLabel?: string;
}

export interface OTDRTraceResponse {
  cableId: string;
  cableCode: string;
  cableTier: CableTier;
  faultDistanceM: number;
  totalSpanLengthM: number;
  faultCoord: Coord;
  nearestChamber: TelecomChamber;
  distanceToChamberM: number;
  affectedNodeIds: string[];
  affectedCableIds: string[];
  affectedBuildingIds: string[];
  affectedHomes: number;
  affectedCriticalSites: string[];
  protectionRingActive: boolean;
  estimatedRepairHours: number;
  traceCurve: OTDRSample[];
  computeTimeMs: number;
  engineMode: string;
}
