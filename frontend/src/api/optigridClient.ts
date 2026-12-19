import {
  buildGraceTHDExport,
  computeLocalPlan,
  ensureStaticDataset,
  traceLocalOTDR,
} from '../engine/localFtthEngine';
import type { OTDRTraceResponse, PlanConfig, PlanResponse } from '../types/ftth';

const IS_STATIC_HOST =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('github.io') || window.location.protocol === 'file:');

async function fetchWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 1500): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPlan(config: PlanConfig): Promise<PlanResponse> {
  if (!IS_STATIC_HOST) {
    try {
      return await fetchWithTimeout<PlanResponse>('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
    } catch {
      // Fall through to real-data static edge engine
    }
  }
  await ensureStaticDataset();
  return computeLocalPlan(config);
}

export async function fetchOTDRTrace(
  cableId: string,
  distanceM: number,
  config: PlanConfig
): Promise<OTDRTraceResponse> {
  if (!IS_STATIC_HOST) {
    try {
      return await fetchWithTimeout<OTDRTraceResponse>('/api/otdr/trace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cableId, distanceM, config }),
      });
    } catch {
      // Fall through to real-data static edge engine
    }
  }
  await ensureStaticDataset();
  return traceLocalOTDR(cableId, distanceM, config);
}

export function downloadGraceTHD(plan: PlanResponse): void {
  const payload = buildGraceTHDExport(plan);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `optigrid-gracethd-${plan.config.gponClass.replace('+', 'plus')}-${plan.config.splitterRatio.replace(':', 'x')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
