import type {
  BOQItem,
  BudgetStatus,
  Building,
  Coord,
  FTTHCable,
  FTTHNode,
  OpticalBudgetBreakdown,
  OTDRSample,
  OTDRTraceResponse,
  PlanConfig,
  PlanResponse,
  TelecomChamber,
} from '../types/ftth';

const EARTH_RADIUS_M = 6371000;
const ATTEN_1310 = 0.35;
const ATTEN_1550 = 0.22;
const SPLICE_LOSS = 0.1;
const CONNECTOR_LOSS = 0.5;
const OLT_TX_DBM = 3.5;

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

export const DEFAULT_CONFIG: PlanConfig = {
  gponClass: 'B+',
  splitterRatio: '1:32',
  spareFiberPct: 20,
  trenchCostPerM: 85,
  aerialCostPerM: 28,
  aerialSharePct: 15,
  spliceCount: 6,
  connectorCount: 4,
};

export function haversineMeters(a: Coord, b: Coord): number {
  const lon1 = (a[0] * Math.PI) / 180;
  const lat1 = (a[1] * Math.PI) / 180;
  const lon2 = (b[0] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  const sLat = Math.sin(dLat / 2);
  const sLon = Math.sin(dLon / 2);
  const h = sLat * sLat + Math.cos(lat1) * Math.cos(lat2) * sLon * sLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

function polylineLengthM(path: Coord[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineMeters(path[i - 1], path[i]);
  }
  return total;
}

function interpolateAlongPath(path: Coord[], distanceM: number): Coord {
  if (path.length === 0) return [0, 0];
  if (path.length === 1 || distanceM <= 0) return path[0];
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const segLen = haversineMeters(path[i - 1], path[i]);
    if (acc + segLen >= distanceM && segLen > 0) {
      const frac = (distanceM - acc) / segLen;
      return [
        round6(path[i - 1][0] + (path[i][0] - path[i - 1][0]) * frac),
        round6(path[i - 1][1] + (path[i][1] - path[i - 1][1]) * frac),
      ];
    }
    acc += segLen;
  }
  return path[path.length - 1];
}

function sizeCable(activeFibers: number, sparePct: number): number {
  const req = Math.ceil(activeFibers * (1 + sparePct / 100));
  for (const s of [12, 24, 48, 72, 144, 288]) {
    if (s >= req) return s;
  }
  return 288;
}

function computeBudget(totalDistanceM: number, cfg: PlanConfig): OpticalBudgetBreakdown {
  const distKm = totalDistanceM / 1000;
  const fiber1310 = distKm * ATTEN_1310;
  const fiber1550 = distKm * ATTEN_1550;
  const splitterLoss = cfg.splitterRatio === '1:64' ? 21.0 : 17.5;
  const spliceLoss = cfg.spliceCount * SPLICE_LOSS;
  const connectorLoss = cfg.connectorCount * CONNECTOR_LOSS;
  const total1310 = fiber1310 + splitterLoss + spliceLoss + connectorLoss;
  const total1550 = fiber1550 + splitterLoss + spliceLoss + connectorLoss;
  const maxAllowed = cfg.gponClass === 'C+' ? 32.0 : 28.0;
  const margin = maxAllowed - total1310;
  let status: BudgetStatus = 'PASS';
  if (margin < 0) status = 'FAIL';
  else if (margin < 2.5) status = 'MARGINAL';

  return {
    totalDistanceKm: round3(distKm),
    fiberLoss1310Db: round2(fiber1310),
    fiberLoss1550Db: round2(fiber1550),
    splitterLossDb: round2(splitterLoss),
    spliceLossDb: round2(spliceLoss),
    connectorLossDb: round2(connectorLoss),
    totalLoss1310Db: round2(total1310),
    totalLoss1550Db: round2(total1550),
    maxAllowedDb: maxAllowed,
    margin1310Db: round2(margin),
    oltTxPowerDbm: OLT_TX_DBM,
    ontRxPowerDbm: round2(OLT_TX_DBM - total1310),
    status,
  };
}

// Build deterministic Courbevoie / La Défense dataset mirroring backend/internal/data/courbevoie.go
interface RoadNode {
  id: string;
  name: string;
  coord: Coord;
}

const dataset = (() => {
  const cols = 7;
  const rows = 5;
  const baseLon = 2.2425;
  const baseLat = 48.8925;
  const stepLon = 0.0036;
  const stepLat = 0.0024;
  const avenues = [
    'Bd de la Mission Marchand',
    'Av. Léonard de Vinci',
    'Rue de Bezons',
    'Av. Marceau',
    'Rue de Colombes',
    'Bd Saint-Denis',
    'Quai du Président Paul Doumer',
  ];
  const crossStreets = [
    "Rue de l'Alma",
    'Rue Baudin',
    'Av. de la République',
    'Rue Victor Hugo',
    'Av. Gambetta',
  ];

  const roadNodes: Record<string, RoadNode> = {};
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = `R-${r}-${c}`;
      const jLon = Math.sin((r * 7 + c) * 1.3) * 0.00018;
      const jLat = Math.cos((c * 5 + r) * 1.1) * 0.00012;
      roadNodes[id] = {
        id,
        name: `${avenues[c]} × ${crossStreets[r]}`,
        coord: [round6(baseLon + c * stepLon + jLon), round6(baseLat + r * stepLat + jLat)],
      };
    }
  }

  const adj: Record<string, { to: string; weight: number }[]> = {};
  const addEdge = (a: string, b: string) => {
    const w = haversineMeters(roadNodes[a].coord, roadNodes[b].coord);
    (adj[a] ??= []).push({ to: b, weight: w });
    (adj[b] ??= []).push({ to: a, weight: w });
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cur = `R-${r}-${c}`;
      if (c + 1 < cols) addEdge(cur, `R-${r}-${c + 1}`);
      if (r + 1 < rows) addEdge(cur, `R-${r + 1}-${c}`);
    }
  }

  const nodes: FTTHNode[] = [
    { id: 'NRO-IDF-92A', code: 'NRO-92026-A', type: 'NRO', label: 'NRO Courbevoie Central (OLT)', capacityFo: 576, homesServed: 0, coord: roadNodes['R-2-0'].coord, roadNodeId: 'R-2-0' },
    { id: 'SRO-92-01', code: 'PM-92026-001', type: 'SRO', label: "SRO Faubourg de l'Arche", parentId: 'NRO-IDF-92A', capacityFo: 144, homesServed: 0, coord: roadNodes['R-3-2'].coord, roadNodeId: 'R-3-2' },
    { id: 'SRO-92-02', code: 'PM-92026-002', type: 'SRO', label: 'SRO Coeur de Ville', parentId: 'NRO-IDF-92A', capacityFo: 144, homesServed: 0, coord: roadNodes['R-1-2'].coord, roadNodeId: 'R-1-2' },
    { id: 'SRO-92-03', code: 'PM-92026-003', type: 'SRO', label: 'SRO Bécon-les-Bruyères', parentId: 'NRO-IDF-92A', capacityFo: 144, homesServed: 0, coord: roadNodes['R-3-5'].coord, roadNodeId: 'R-3-5' },
    { id: 'SRO-92-04', code: 'PM-92026-004', type: 'SRO', label: 'SRO Quais de Seine', parentId: 'NRO-IDF-92A', capacityFo: 144, homesServed: 0, coord: roadNodes['R-1-5'].coord, roadNodeId: 'R-1-5' },
  ];

  const pboSpecs = [
    { id: 'PBO-01', parentId: 'SRO-92-01', roadId: 'R-4-1', label: 'PBO Arche Nord' },
    { id: 'PBO-02', parentId: 'SRO-92-01', roadId: 'R-4-2', label: 'PBO Léonard de Vinci' },
    { id: 'PBO-03', parentId: 'SRO-92-01', roadId: 'R-3-1', label: 'PBO Mission Marchand' },
    { id: 'PBO-04', parentId: 'SRO-92-01', roadId: 'R-4-3', label: 'PBO Gambetta Ouest' },
    { id: 'PBO-05', parentId: 'SRO-92-02', roadId: 'R-0-1', label: 'PBO Alma Sud' },
    { id: 'PBO-06', parentId: 'SRO-92-02', roadId: 'R-0-2', label: 'PBO Défense Est' },
    { id: 'PBO-07', parentId: 'SRO-92-02', roadId: 'R-1-1', label: 'PBO Baudin Ouest' },
    { id: 'PBO-08', parentId: 'SRO-92-02', roadId: 'R-2-3', label: 'PBO République Centre' },
    { id: 'PBO-09', parentId: 'SRO-92-03', roadId: 'R-4-4', label: 'PBO Colombes Nord' },
    { id: 'PBO-10', parentId: 'SRO-92-03', roadId: 'R-4-5', label: 'PBO Bécon Gare' },
    { id: 'PBO-11', parentId: 'SRO-92-03', roadId: 'R-4-6', label: 'PBO Saint-Denis Nord' },
    { id: 'PBO-12', parentId: 'SRO-92-03', roadId: 'R-3-6', label: 'PBO Quai Doumer Nord' },
    { id: 'PBO-13', parentId: 'SRO-92-04', roadId: 'R-2-4', label: 'PBO Marceau Est' },
    { id: 'PBO-14', parentId: 'SRO-92-04', roadId: 'R-0-4', label: 'PBO Alma Est' },
    { id: 'PBO-15', parentId: 'SRO-92-04', roadId: 'R-0-5', label: 'PBO Seine Sud' },
    { id: 'PBO-16', parentId: 'SRO-92-04', roadId: 'R-1-6', label: 'PBO Quai Doumer Sud' },
  ];

  pboSpecs.forEach((p, i) => {
    nodes.push({
      id: p.id,
      code: `PBO-92026-${String(i + 1).padStart(3, '0')}`,
      type: 'PBO',
      label: p.label,
      parentId: p.parentId,
      capacityFo: 12,
      homesServed: 0,
      coord: roadNodes[p.roadId].coord,
      roadNodeId: p.roadId,
    });
  });

  const chamberRoadIds = [
    'R-2-0', 'R-2-1', 'R-2-2', 'R-2-3', 'R-2-4', 'R-2-5', 'R-2-6',
    'R-3-2', 'R-3-3', 'R-3-4', 'R-3-5',
    'R-1-2', 'R-1-3', 'R-1-4', 'R-1-5',
    'R-4-2', 'R-4-5', 'R-0-2',
  ];
  const chambers: TelecomChamber[] = chamberRoadIds.map((rid, i) => ({
    id: `CH-${String(i + 1).padStart(2, '0')}`,
    code: `CH-92026-${String(i + 1).padStart(3, '0')}`,
    chamberType: i % 3 === 0 ? 'L3T' : 'L2T',
    streetName: roadNodes[rid].name,
    coord: roadNodes[rid].coord,
  }));

  const buildings: Omit<Building, 'budget' | 'sroId'>[] = [];
  let bIdx = 0;
  pboSpecs.forEach((p, pIdx) => {
    const center = roadNodes[p.roadId].coord;
    for (let k = 0; k < 7; k++) {
      bIdx++;
      const angle = k * ((2 * Math.PI) / 7) + pIdx * 0.35;
      const rLon = 0.00055 + ((k + pIdx) % 3) * 0.00032;
      const rLat = 0.00038 + ((k + pIdx) % 3) * 0.00022;
      const cLon = center[0] + Math.cos(angle) * rLon;
      const cLat = center[1] + Math.sin(angle) * rLat;
      const w = 0.00024 + (bIdx % 4) * 0.00005;
      const h = 0.00016 + (bIdx % 3) * 0.00004;
      const footprint: Coord[] = [
        [round6(cLon - w / 2), round6(cLat - h / 2)],
        [round6(cLon + w / 2), round6(cLat - h / 2)],
        [round6(cLon + w / 2), round6(cLat + h / 2)],
        [round6(cLon - w / 2), round6(cLat + h / 2)],
        [round6(cLon - w / 2), round6(cLat - h / 2)],
      ];
      let units = 6 + ((bIdx * 5) % 18);
      let heightM = 11 + ((bIdx * 7) % 26);
      let name = `Résidence ${p.label.slice(4)} #${k + 1}`;
      let isCritical = false;
      let criticalLabel: string | undefined;

      if (p.id === 'PBO-10' && k === 2) {
        name = 'Hôpital Franco-Britannique';
        isCritical = true;
        criticalLabel = 'Hospital / SLA Tier-1';
        units = 32;
        heightM = 28;
      } else if (p.id === 'PBO-16' && k === 4) {
        name = '5G Macro Site IDF-924';
        isCritical = true;
        criticalLabel = '5G Backhaul Tower / SLA Tier-1';
        units = 12;
        heightM = 42;
      } else if (p.id === 'PBO-02' && k === 1) {
        name = 'Campus Tech La Défense';
        isCritical = true;
        criticalLabel = 'Enterprise Fiber SLA';
        units = 28;
        heightM = 36;
      }

      buildings.push({
        id: `BLD-${String(bIdx).padStart(3, '0')}`,
        name,
        address: `${10 + bIdx * 2} ${roadNodes[p.roadId].name}`,
        pboId: p.id,
        units,
        heightM,
        isCritical,
        criticalLabel,
        centroid: [round6(cLon), round6(cLat)],
        footprint,
      });
    }
  });

  return { roadNodes, adj, nodes, chambers, buildings };
})();

function shortestRoadPath(startId: string, endId: string): { path: Coord[]; lengthM: number } {
  const dist: Record<string, number> = {};
  const prev: Record<string, string> = {};
  const visited = new Set<string>();
  Object.keys(dataset.roadNodes).forEach((id) => {
    dist[id] = Infinity;
  });
  dist[startId] = 0;

  while (true) {
    let cur = '';
    let best = Infinity;
    for (const id of Object.keys(dist)) {
      if (!visited.has(id) && dist[id] < best) {
        best = dist[id];
        cur = id;
      }
    }
    if (!cur || cur === endId) break;
    visited.add(cur);
    for (const e of dataset.adj[cur] ?? []) {
      const nd = best + e.weight;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        prev[e.to] = cur;
      }
    }
  }

  const seq: string[] = [];
  let cur: string | undefined = endId;
  while (cur) {
    seq.push(cur);
    if (cur === startId) break;
    cur = prev[cur];
  }
  seq.reverse();
  const path = seq.map((id) => dataset.roadNodes[id].coord);
  return { path, lengthM: polylineLengthM(path) };
}

export function computeLocalPlan(cfg: PlanConfig): PlanResponse {
  const t0 = performance.now();
  const nodeMap: Record<string, FTTHNode> = {};
  const nodes = dataset.nodes.map((n) => {
    const cp = { ...n, splitterRatio: cfg.splitterRatio, homesServed: 0 };
    nodeMap[cp.id] = cp;
    return cp;
  });

  let totalHomes = 0;
  for (const b of dataset.buildings) {
    nodeMap[b.pboId].homesServed += b.units;
    const sroId = nodeMap[b.pboId].parentId!;
    nodeMap[sroId].homesServed += b.units;
    totalHomes += b.units;
  }
  nodeMap['NRO-IDF-92A'].homesServed = totalHomes;

  const cables: FTTHCable[] = [];
  const nodeDistFromNRO: Record<string, number> = { 'NRO-IDF-92A': 0 };
  let totalFeederM = 0;
  let totalDistM = 0;
  let totalDropM = 0;

  let fIdx = 0;
  for (const n of nodes) {
    if (n.type !== 'SRO') continue;
    fIdx++;
    const parent = nodeMap[n.parentId!];
    const { path, lengthM: rawLen } = shortestRoadPath(parent.roadNodeId, n.roadNodeId);
    const lengthM = round1(rawLen * 1.12);
    const activeFibers = Math.max(24, Math.ceil(n.homesServed / 8));
    cables.push({
      id: `CAB-F-${String(fIdx).padStart(2, '0')}`,
      code: `F-NRO01-${n.id}`,
      tier: 'FEEDER',
      fromNodeId: parent.id,
      toNodeId: n.id,
      fiberCount: sizeCable(activeFibers, cfg.spareFiberPct),
      activeFibers,
      deploymentMode: 'UNDERGROUND',
      lengthM,
      path,
    });
    nodeDistFromNRO[n.id] = lengthM;
    totalFeederM += lengthM;
  }

  let dIdx = 0;
  for (const n of nodes) {
    if (n.type !== 'PBO') continue;
    dIdx++;
    const parent = nodeMap[n.parentId!];
    const { path, lengthM: rawLen } = shortestRoadPath(parent.roadNodeId, n.roadNodeId);
    const lengthM = round1(rawLen * 1.1);
    const activeFibers = Math.max(8, Math.ceil(n.homesServed / 4));
    const deploymentMode = cfg.aerialSharePct > 0 && ((dIdx * 29) % 100) < cfg.aerialSharePct ? 'AERIAL' : 'UNDERGROUND';
    cables.push({
      id: `CAB-D-${String(dIdx).padStart(2, '0')}`,
      code: `D-${parent.id}-${n.id}`,
      tier: 'DISTRIBUTION',
      fromNodeId: parent.id,
      toNodeId: n.id,
      fiberCount: sizeCable(activeFibers, cfg.spareFiberPct),
      activeFibers,
      deploymentMode,
      lengthM,
      path,
    });
    nodeDistFromNRO[n.id] = nodeDistFromNRO[parent.id] + lengthM;
    totalDistM += lengthM;
  }

  let passCount = 0;
  let marginalCount = 0;
  let failCount = 0;
  let sumLoss = 0;
  let maxLoss = 0;

  const buildings: Building[] = dataset.buildings.map((b, i) => {
    const pbo = nodeMap[b.pboId];
    const dropLenM = round1(haversineMeters(pbo.coord, b.centroid) * 1.15);
    totalDropM += dropLenM;
    const deploymentMode = cfg.aerialSharePct > 0 && ((i * 37) % 100) < cfg.aerialSharePct ? 'AERIAL' : 'UNDERGROUND';
    cables.push({
      id: `CAB-DR-${String(i + 1).padStart(3, '0')}`,
      code: `DR-${pbo.id}-${b.id}`,
      tier: 'DROP',
      fromNodeId: pbo.id,
      toNodeId: b.id,
      fiberCount: 12,
      activeFibers: b.units,
      deploymentMode,
      lengthM: dropLenM,
      path: [pbo.coord, b.centroid],
    });

    const totalOpticalDistM = 3200 + nodeDistFromNRO[pbo.id] + dropLenM;
    const budget = computeBudget(totalOpticalDistM, cfg);
    if (budget.status === 'PASS') passCount++;
    else if (budget.status === 'MARGINAL') marginalCount++;
    else failCount++;
    sumLoss += budget.totalLoss1310Db;
    if (budget.totalLoss1310Db > maxLoss) maxLoss = budget.totalLoss1310Db;

    return {
      ...b,
      sroId: pbo.parentId!,
      budget,
    };
  });

  let undergroundM = 0;
  let aerialM = 0;
  for (const c of cables) {
    if (c.deploymentMode === 'AERIAL') aerialM += c.lengthM;
    else undergroundM += c.lengthM;
  }

  const boq: BOQItem[] = [
    { category: 'Civil Works', item: 'Underground Trenching & HDPE Ducts', quantity: round1(undergroundM), unit: 'm', unitCostEur: cfg.trenchCostPerM, totalCostEur: round2(undergroundM * cfg.trenchCostPerM) },
    { category: 'Civil Works', item: 'Aerial Pole Attachment & Strand', quantity: round1(aerialM), unit: 'm', unitCostEur: cfg.aerialCostPerM, totalCostEur: round2(aerialM * cfg.aerialCostPerM) },
    { category: 'Optical Cable', item: 'Feeder Fiber Cable (72F–144F G.652D)', quantity: round1(totalFeederM), unit: 'm', unitCostEur: 4.8, totalCostEur: round2(totalFeederM * 4.8) },
    { category: 'Optical Cable', item: 'Distribution Fiber Cable (24F–48F G.652D)', quantity: round1(totalDistM), unit: 'm', unitCostEur: 2.4, totalCostEur: round2(totalDistM * 2.4) },
    { category: 'Optical Cable', item: 'Drop Fiber Cable (12F Indoor/Outdoor)', quantity: round1(totalDropM), unit: 'm', unitCostEur: 1.15, totalCostEur: round2(totalDropM * 1.15) },
    { category: 'Passive Equipment', item: `SRO Street Cabinets + ${cfg.splitterRatio} PLC Splitters`, quantity: 4, unit: 'unit', unitCostEur: 6500, totalCostEur: 26000 },
    { category: 'Passive Equipment', item: 'PBO Optical Drop Boxes & Splice Trays', quantity: 16, unit: 'unit', unitCostEur: 380, totalCostEur: 6080 },
    { category: 'Active OLT', item: `NRO OLT GPON Class ${cfg.gponClass} Line Cards`, quantity: 1, unit: 'chassis', unitCostEur: 18500, totalCostEur: 18500 },
  ];

  const totalCapexEur = round2(boq.reduce((s, x) => s + x.totalCostEur, 0));
  return {
    district: 'Courbevoie / La Défense — FTTH Zone 92026',
    config: cfg,
    summary: {
      totalHomesPassed: totalHomes,
      totalBuildings: buildings.length,
      totalFeederM: round1(totalFeederM),
      totalDistributionM: round1(totalDistM),
      totalDropM: round1(totalDropM),
      totalFiberKm: round2((totalFeederM + totalDistM + totalDropM) / 1000),
      passCount,
      marginalCount,
      failCount,
      avgLoss1310Db: round2(sumLoss / buildings.length),
      maxLoss1310Db: round2(maxLoss),
      totalCapexEur,
      costPerHomePassedEur: round2(totalCapexEur / totalHomes),
    },
    boq,
    nodes,
    chambers: dataset.chambers,
    cables,
    buildings,
    computeTimeMs: round3(performance.now() - t0),
    engineMode: 'edge-ts-mirror',
  };
}

export function traceLocalOTDR(cableId: string, distanceM: number, cfg: PlanConfig): OTDRTraceResponse {
  const t0 = performance.now();
  const plan = computeLocalPlan(cfg);
  const target = plan.cables.find((c) => c.id === cableId) ?? plan.cables[0];
  const distM = Math.max(0, Math.min(distanceM, target.lengthM));
  const faultCoord = interpolateAlongPath(target.path, distM);

  let nearestChamber = plan.chambers[0];
  let minChamberDist = haversineMeters(faultCoord, nearestChamber.coord);
  for (const ch of plan.chambers.slice(1)) {
    const d = haversineMeters(faultCoord, ch.coord);
    if (d < minChamberDist) {
      minChamberDist = d;
      nearestChamber = ch;
    }
  }

  const outgoing: Record<string, FTTHCable[]> = {};
  for (const c of plan.cables) {
    (outgoing[c.fromNodeId] ??= []).push(c);
  }

  const affectedNodes = new Set<string>([target.toNodeId]);
  const affectedCables = new Set<string>([target.id]);
  const queue = [target.toNodeId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const c of outgoing[cur] ?? []) {
      affectedCables.add(c.id);
      if (!affectedNodes.has(c.toNodeId)) {
        affectedNodes.add(c.toNodeId);
        queue.push(c.toNodeId);
      }
    }
  }

  const affectedBuildingIds: string[] = [];
  const affectedCriticalSites: string[] = [];
  let affectedHomes = 0;
  for (const b of plan.buildings) {
    if (affectedNodes.has(b.id) || affectedNodes.has(b.pboId)) {
      affectedBuildingIds.push(b.id);
      affectedHomes += b.units;
      if (b.isCritical) {
        affectedCriticalSites.push(`${b.name} (${b.criticalLabel})`);
      }
    }
  }

  const spanKm = target.lengthM / 1000;
  const faultKm = distM / 1000;
  const maxKm = Math.max(spanKm * 1.25, 0.5);
  const steps = 48;
  const launchPower = 38.0;
  const traceCurve: OTDRSample[] = [];
  for (let i = 0; i <= steps; i++) {
    const d = (maxKm * i) / steps;
    let powerDb: number;
    let eventLabel: string | undefined;
    if (i === 0) {
      powerDb = launchPower + 3.2;
      eventLabel = 'OLT Launch Connector';
    } else if (Math.abs(d - faultKm) < (maxKm / steps) * 0.65) {
      powerDb = launchPower - d * ATTEN_1550 * 4.0 + 5.8;
      eventLabel = `Fiber Break (${faultKm.toFixed(2)} km)`;
    } else if (d < faultKm) {
      powerDb = launchPower - d * ATTEN_1550 * 4.0;
      if (d > faultKm * 0.48) powerDb -= 0.65;
      if (target.tier === 'DISTRIBUTION' && d > faultKm * 0.25) powerDb -= 1.2;
    } else {
      powerDb = 4.2 + Math.sin(i * 2.7) * 0.6;
    }
    traceCurve.push({ distanceKm: round3(d), powerDb: round2(powerDb), eventLabel });
  }

  return {
    cableId: target.id,
    cableCode: target.code,
    cableTier: target.tier,
    faultDistanceM: round1(distM),
    totalSpanLengthM: target.lengthM,
    faultCoord,
    nearestChamber,
    distanceToChamberM: round1(minChamberDist),
    affectedNodeIds: Array.from(affectedNodes).sort(),
    affectedCableIds: Array.from(affectedCables).sort(),
    affectedBuildingIds,
    affectedHomes,
    affectedCriticalSites,
    protectionRingActive: target.tier === 'FEEDER' && target.id === 'CAB-F-01',
    estimatedRepairHours: target.tier === 'FEEDER' ? 5.5 : target.tier === 'DISTRIBUTION' ? 3.5 : 2.5,
    traceCurve,
    computeTimeMs: round3(performance.now() - t0),
    engineMode: 'edge-ts-mirror',
  };
}

export function buildGraceTHDExport(plan: PlanResponse) {
  return {
    standard: 'GraceTHD-v2-inspired',
    district: plan.district,
    crs: 'EPSG:4326',
    exported_at: new Date().toISOString(),
    summary: plan.summary,
    t_noeud: plan.nodes,
    t_ptech: plan.chambers,
    t_cable: plan.cables,
    t_suf: plan.buildings,
  };
}
