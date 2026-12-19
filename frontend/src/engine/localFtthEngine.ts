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

interface StaticBuilding {
  id: string;
  name: string;
  address: string;
  pboId: string;
  sroId: string;
  units: number;
  heightM: number;
  isCritical?: boolean;
  criticalLabel?: string;
  centroid: Coord;
  footprint: Coord[];
}

interface StaticDataset {
  district: string;
  nodes: FTTHNode[];
  chambers: TelecomChamber[];
  trunkCables: FTTHCable[];
  buildings: StaticBuilding[];
}

let cachedDataset: StaticDataset | null = null;
let loadingPromise: Promise<StaticDataset> | null = null;

export async function ensureStaticDataset(): Promise<StaticDataset> {
  if (cachedDataset) return cachedDataset;
  if (!loadingPromise) {
    loadingPromise = fetch('./data/courbevoie_static.json')
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load static dataset: HTTP ${res.status}`);
        return res.json() as Promise<StaticDataset>;
      })
      .then((ds) => {
        cachedDataset = ds;
        return ds;
      });
  }
  return loadingPromise;
}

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
  const required = Math.ceil(activeFibers * (1 + sparePct / 100));
  for (const s of [12, 24, 48, 72, 144, 288, 576]) {
    if (required <= s) return s;
  }
  return 576;
}

function computeOpticalBudget(totalDistanceM: number, cfg: PlanConfig): OpticalBudgetBreakdown {
  const distKm = totalDistanceM / 1000;
  const fiber1310 = distKm * ATTEN_1310;
  const fiber1550 = distKm * ATTEN_1550;
  const splitterLoss = cfg.splitterRatio === '1:64' ? 20.5 : 17.0;
  const spliceLoss = cfg.spliceCount * SPLICE_LOSS;
  const connectorLoss = cfg.connectorCount * CONNECTOR_LOSS;

  const total1310 = fiber1310 + splitterLoss + spliceLoss + connectorLoss;
  const total1550 = fiber1550 + splitterLoss + spliceLoss + connectorLoss;
  const maxAllowed = cfg.gponClass === 'C+' ? 32.0 : 28.0;
  const margin = maxAllowed - total1310;

  let status: BudgetStatus = 'PASS';
  if (margin < 0) status = 'FAIL';
  else if (margin < 2.0) status = 'MARGINAL';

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

export function createEmptyPlan(cfg: PlanConfig): PlanResponse {
  return {
    district: 'Courbevoie (INSEE 92026) — Loading Real BDNB + IGN Data...',
    engineMode: 'static-edge',
    computeTimeMs: 0,
    config: cfg,
    nodes: [],
    chambers: [],
    cables: [],
    buildings: [],
    boq: [],
    summary: {
      totalHomesPassed: 0,
      totalBuildings: 0,
      totalFeederM: 0,
      totalDistributionM: 0,
      totalDropM: 0,
      totalFiberKm: 0,
      passCount: 0,
      marginalCount: 0,
      failCount: 0,
      avgLoss1310Db: 0,
      maxLoss1310Db: 0,
      totalCapexEur: 0,
      costPerHomePassedEur: 0,
    },
  };
}

export function computeLocalPlan(cfg: PlanConfig): PlanResponse {
  if (!cachedDataset) return createEmptyPlan(cfg);

  const t0 = performance.now();
  const ds = cachedDataset;

  const nodeMap = new Map<string, FTTHNode>();
  const nodes: FTTHNode[] = ds.nodes.map((n) => {
    const cp: FTTHNode = {
      ...n,
      splitterRatio: n.type === 'SRO' ? cfg.splitterRatio : n.splitterRatio,
      homesServed: 0,
    };
    nodeMap.set(cp.id, cp);
    return cp;
  });

  const homesPerPBO = new Map<string, number>();
  const homesPerSRO = new Map<string, number>();
  let totalHomes = 0;

  for (const b of ds.buildings) {
    homesPerPBO.set(b.pboId, (homesPerPBO.get(b.pboId) ?? 0) + b.units);
    homesPerSRO.set(b.sroId, (homesPerSRO.get(b.sroId) ?? 0) + b.units);
    totalHomes += b.units;
  }

  for (const n of nodes) {
    if (n.type === 'NRO') n.homesServed = totalHomes;
    else if (n.type === 'SRO') n.homesServed = homesPerSRO.get(n.id) ?? 0;
    else if (n.type === 'PBO') n.homesServed = homesPerPBO.get(n.id) ?? 0;
  }

  const cables: FTTHCable[] = [];
  const sroFeederLen = new Map<string, number>();
  const pboDistLen = new Map<string, number>();

  let totalFeederM = 0;
  let totalDistM = 0;
  let totalDropM = 0;
  let aerialDistCount = 0;
  let distIdx = 0;

  for (const tc of ds.trunkCables) {
    if (tc.tier === 'FEEDER') {
      const active = Math.max(12, Math.ceil((homesPerSRO.get(tc.toNodeId) ?? 0) / 8));
      const fo = sizeCable(active, cfg.spareFiberPct);
      totalFeederM += tc.lengthM;
      sroFeederLen.set(tc.toNodeId, tc.lengthM);
      cables.push({
        ...tc,
        fiberCount: fo,
        activeFibers: active,
        deploymentMode: 'UNDERGROUND',
      });
    } else if (tc.tier === 'DISTRIBUTION') {
      distIdx++;
      const active = Math.max(6, Math.ceil((homesPerPBO.get(tc.toNodeId) ?? 0) / 4));
      const fo = sizeCable(active, cfg.spareFiberPct);
      const isAerial = (distIdx * 23) % 100 < cfg.aerialSharePct;
      if (isAerial) aerialDistCount++;
      totalDistM += tc.lengthM;
      pboDistLen.set(tc.toNodeId, tc.lengthM);
      cables.push({
        ...tc,
        fiberCount: fo,
        activeFibers: active,
        deploymentMode: isAerial ? 'AERIAL' : 'UNDERGROUND',
      });
    }
  }

  const buildings: Building[] = [];
  let passCount = 0;
  let marginalCount = 0;
  let failCount = 0;
  let maxLoss = 0;
  let sumLoss = 0;
  let dropIdx = 0;

  for (const bs of ds.buildings) {
    dropIdx++;
    const pbo = nodeMap.get(bs.pboId);
    const pboCoord: Coord = pbo ? pbo.coord : bs.centroid;
    const dropLen = round1(Math.max(18, haversineMeters(pboCoord, bs.centroid) * 1.15));
    totalDropM += dropLen;

    const isAerial = (dropIdx * 17) % 100 < cfg.aerialSharePct;
    cables.push({
      id: `CAB-DR-${String(dropIdx).padStart(4, '0')}`,
      code: `DR-${bs.pboId}-${bs.id}`,
      tier: 'DROP',
      fromNodeId: bs.pboId,
      toNodeId: bs.id,
      fiberCount: 4,
      activeFibers: Math.min(4, Math.max(1, Math.ceil(bs.units / 12))),
      deploymentMode: isAerial ? 'AERIAL' : 'UNDERGROUND',
      lengthM: dropLen,
      path: [pboCoord, bs.centroid],
    });

    const totalOpticalDistM =
      (sroFeederLen.get(bs.sroId) ?? 0) + (pboDistLen.get(bs.pboId) ?? 0) + dropLen;
    const budget = computeOpticalBudget(totalOpticalDistM, cfg);
    if (budget.status === 'PASS') passCount++;
    else if (budget.status === 'MARGINAL') marginalCount++;
    else failCount++;
    if (budget.totalLoss1310Db > maxLoss) maxLoss = budget.totalLoss1310Db;
    sumLoss += budget.totalLoss1310Db;

    buildings.push({
      id: bs.id,
      name: bs.name,
      address: bs.address,
      pboId: bs.pboId,
      sroId: bs.sroId,
      units: bs.units,
      heightM: bs.heightM,
      isCritical: Boolean(bs.isCritical),
      criticalLabel: bs.criticalLabel,
      centroid: bs.centroid,
      footprint: bs.footprint,
      budget,
    });
  }

  const aerialM = totalDistM * (aerialDistCount / Math.max(1, distIdx)) + totalDropM * (cfg.aerialSharePct / 100);
  const undergroundM = Math.max(0, totalFeederM + totalDistM + totalDropM - aerialM);
  const pboCount = nodes.filter((n) => n.type === 'PBO').length;

  const boq: BOQItem[] = [
    {
      category: 'Civil Works',
      item: 'Underground Ducting & Micro-Trenching',
      quantity: round1(undergroundM),
      unit: 'm',
      unitCostEur: cfg.trenchCostPerM,
      totalCostEur: round2(undergroundM * cfg.trenchCostPerM),
    },
    {
      category: 'Civil Works',
      item: 'Aerial Pole / Facade Attachment',
      quantity: round1(aerialM),
      unit: 'm',
      unitCostEur: cfg.aerialCostPerM,
      totalCostEur: round2(aerialM * cfg.aerialCostPerM),
    },
    {
      category: 'Optical Cable',
      item: 'Feeder Optical Cable (72F–288F G.652D)',
      quantity: round1(totalFeederM),
      unit: 'm',
      unitCostEur: 4.8,
      totalCostEur: round2(totalFeederM * 4.8),
    },
    {
      category: 'Optical Cable',
      item: 'Distribution Optical Cable (24F–48F G.652D)',
      quantity: round1(totalDistM),
      unit: 'm',
      unitCostEur: 2.35,
      totalCostEur: round2(totalDistM * 2.35),
    },
    {
      category: 'Optical Cable',
      item: 'Drop Optical Cable (4F G.657A2)',
      quantity: round1(totalDropM),
      unit: 'm',
      unitCostEur: 0.95,
      totalCostEur: round2(totalDropM * 0.95),
    },
    {
      category: 'Active & Passive Nodes',
      item: `NRO OLT Chassis (GPON Class ${cfg.gponClass})`,
      quantity: 1,
      unit: 'unit',
      unitCostEur: cfg.gponClass === 'C+' ? 54000 : 42000,
      totalCostEur: cfg.gponClass === 'C+' ? 54000 : 42000,
    },
    {
      category: 'Active & Passive Nodes',
      item: `SRO Street Cabinets + ${cfg.splitterRatio} PLC Splitters`,
      quantity: 4,
      unit: 'unit',
      unitCostEur: 9200,
      totalCostEur: 36800,
    },
    {
      category: 'Active & Passive Nodes',
      item: 'PBO Optical Distribution Boxes + Splice Trays',
      quantity: pboCount,
      unit: 'unit',
      unitCostEur: 680,
      totalCostEur: round2(pboCount * 680),
    },
    {
      category: 'Civil Works',
      item: 'Telecom Chambers (L2T / L3T) Inspection & Mandrel',
      quantity: ds.chambers.length,
      unit: 'unit',
      unitCostEur: 1450,
      totalCostEur: round2(ds.chambers.length * 1450),
    },
  ];

  const totalCapex = round2(boq.reduce((acc, item) => acc + item.totalCostEur, 0));

  return {
    district: ds.district,
    engineMode: 'static-edge',
    computeTimeMs: round3(performance.now() - t0),
    config: cfg,
    nodes,
    chambers: ds.chambers,
    cables,
    buildings,
    boq,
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
      avgLoss1310Db: round2(sumLoss / Math.max(1, buildings.length)),
      maxLoss1310Db: round2(maxLoss),
      totalCapexEur: totalCapex,
      costPerHomePassedEur: round2(totalCapex / Math.max(1, totalHomes)),
    },
  };
}

export function traceLocalOTDR(cableId: string, distanceM: number, cfg: PlanConfig): OTDRTraceResponse {
  const t0 = performance.now();
  const plan = computeLocalPlan(cfg);

  const target =
    plan.cables.find((c) => c.id === cableId) ??
    plan.cables.find((c) => c.tier === 'FEEDER') ??
    plan.cables[0];

  if (!target) {
    return {
      engineMode: 'static-edge',
      computeTimeMs: 0,
      cableId,
      cableCode: cableId,
      cableTier: 'FEEDER',
      faultDistanceM: 0,
      totalSpanLengthM: 0,
      faultCoord: [2.2545, 48.898],
      nearestChamber: { id: 'CH-01', code: 'CH-92026-01', chamberType: 'L2T', streetName: 'Courbevoie', coord: [2.2545, 48.898] },
      distanceToChamberM: 0,
      affectedNodeIds: [],
      affectedCableIds: [],
      affectedBuildingIds: [],
      affectedHomes: 0,
      affectedCriticalSites: [],
      protectionRingActive: false,
      estimatedRepairHours: 0,
      traceCurve: [],
    };
  }

  const clampedDist = Math.max(5, Math.min(distanceM, Math.max(5, target.lengthM - 5)));
  const faultCoord = interpolateAlongPath(target.path, clampedDist);

  let nearestChamber = plan.chambers[0];
  let bestDist = Infinity;
  for (const ch of plan.chambers) {
    const d = haversineMeters(faultCoord, ch.coord);
    if (d < bestDist) {
      bestDist = d;
      nearestChamber = ch;
    }
  }

  // Downstream BFS traversal
  const outgoing = new Map<string, FTTHCable[]>();
  for (const c of plan.cables) {
    const arr = outgoing.get(c.fromNodeId) ?? [];
    arr.push(c);
    outgoing.set(c.fromNodeId, arr);
  }

  const affectedCableSet = new Set<string>([target.id]);
  const affectedNodeSet = new Set<string>();
  const queue: string[] = [target.toNodeId];
  const visited = new Set<string>([target.toNodeId]);
  affectedNodeSet.add(target.toNodeId);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const c of outgoing.get(cur) ?? []) {
      affectedCableSet.add(c.id);
      if (!visited.has(c.toNodeId)) {
        visited.add(c.toNodeId);
        affectedNodeSet.add(c.toNodeId);
        queue.push(c.toNodeId);
      }
    }
  }

  const affectedBuildingIds: string[] = [];
  const affectedCriticalSites: string[] = [];
  let affectedHomes = 0;

  for (const b of plan.buildings) {
    if (affectedNodeSet.has(b.id) || affectedNodeSet.has(b.pboId) || affectedNodeSet.has(b.sroId)) {
      affectedBuildingIds.push(b.id);
      affectedHomes += b.units;
      if (b.isCritical) {
        affectedCriticalSites.push(`${b.name} (${b.criticalLabel ?? 'Tier-1 SLA'})`);
      }
    }
  }

  const mttr =
    target.tier === 'FEEDER'
      ? round1(3.5 + target.fiberCount / 144)
      : target.tier === 'DISTRIBUTION'
        ? 2.2
        : 1.0;

  // Synthetic 1550nm OTDR backscatter curve with Fresnel spike at break
  const totalKm = Math.max(0.2, (target.lengthM + 180) / 1000);
  const faultKm = clampedDist / 1000;
  const steps = 64;
  const traceCurve: OTDRSample[] = [];
  let spikeInserted = false;

  for (let i = 0; i <= steps; i++) {
    const dKm = (totalKm * i) / steps;
    let powerDb: number;
    let eventLabel: string | undefined;

    if (dKm < faultKm) {
      powerDb = 42.0 - dKm * 0.22 - (dKm > faultKm * 0.45 ? 0.12 : 0);
      if (i === 0) eventLabel = 'OLT Launch';
    } else if (!spikeInserted) {
      spikeInserted = true;
      powerDb = Math.min(46.0, 42.0 - faultKm * 0.22 + 5.8);
      eventLabel = `Fiber Break (${round2(faultKm)} km)`;
    } else {
      powerDb = 4.2 + ((i * 7) % 5) * 0.35;
    }

    traceCurve.push({
      distanceKm: round3(dKm),
      powerDb: round2(powerDb),
      eventLabel,
    });
  }

  return {
    engineMode: 'static-edge',
    computeTimeMs: round3(performance.now() - t0),
    cableId: target.id,
    cableCode: target.code,
    cableTier: target.tier,
    faultDistanceM: round1(clampedDist),
    totalSpanLengthM: target.lengthM,
    faultCoord,
    nearestChamber,
    distanceToChamberM: round1(bestDist),
    affectedNodeIds: Array.from(affectedNodeSet),
    affectedCableIds: Array.from(affectedCableSet),
    affectedBuildingIds,
    affectedHomes,
    affectedCriticalSites,
    protectionRingActive: target.tier === 'FEEDER' && cfg.gponClass === 'C+',
    estimatedRepairHours: mttr,
    traceCurve,
  };
}

export function buildGraceTHDExport(plan: PlanResponse) {
  return {
    schema: 'GraceTHD-inspired-v2.0',
    crs: 'EPSG:4326',
    district: plan.district,
    generatedAt: new Date().toISOString(),
    t_noeud: plan.nodes.map((n) => ({
      nd_code: n.code,
      nd_type: n.type,
      nd_parent: n.parentId ?? null,
      nd_cap_fo: n.capacityFo,
      geom: { type: 'Point', coordinates: n.coord },
    })),
    t_ptech: plan.chambers.map((ch) => ({
      pt_code: ch.code,
      pt_type: ch.chamberType,
      pt_rue: ch.streetName,
      geom: { type: 'Point', coordinates: ch.coord },
    })),
    t_cable: plan.cables.map((c) => ({
      cb_code: c.code,
      cb_tier: c.tier,
      cb_capafo: c.fiberCount,
      cb_mode: c.deploymentMode,
      cb_lg_m: c.lengthM,
      geom: { type: 'LineString', coordinates: c.path },
    })),
    t_suf: plan.buildings.map((b) => ({
      sf_id: b.id,
      sf_nom: b.name,
      sf_adresse: b.address,
      sf_nb_log: b.units,
      sf_pbo: b.pboId,
      sf_loss_db: b.budget.totalLoss1310Db,
      sf_status: b.budget.status,
      geom: { type: 'Polygon', coordinates: [b.footprint] },
    })),
  };
}
