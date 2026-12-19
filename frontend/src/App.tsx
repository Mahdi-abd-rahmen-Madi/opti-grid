import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Compass,
  Cpu,
  Download,
  Layers,
  MapPin,
  Network,
  Radio,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { downloadGraceTHD, fetchOTDRTrace, fetchPlan } from './api/optigridClient';
import { FtthMap } from './components/FtthMap';
import { OpticalWaterfall } from './components/OpticalWaterfall';
import { OtdrChart } from './components/OtdrChart';
import { STORY_CHAPTERS, StoryTour, type StoryCamera } from './components/StoryTour';
import { computeLocalPlan, DEFAULT_CONFIG, traceLocalOTDR } from './engine/localFtthEngine';
import type { Building, FTTHCable, OTDRTraceResponse, PlanConfig, PlanResponse } from './types/ftth';

export function App() {
  const [storyActive, setStoryActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return new URLSearchParams(window.location.search).get('explore') !== '1';
  });
  const [storyChapter, setStoryChapter] = useState<number>(0);
  const [cameraTarget, setCameraTarget] = useState<StoryCamera | null>(null);
  const [mode, setMode] = useState<'planner' | 'otdr'>('planner');
  const [config, setConfig] = useState<PlanConfig>(DEFAULT_CONFIG);
  const [plan, setPlan] = useState<PlanResponse>(() => computeLocalPlan(DEFAULT_CONFIG));
  const [selectedCableId, setSelectedCableId] = useState<string>('CAB-F-03');
  const [otdrDistanceM, setOtdrDistanceM] = useState<number>(420);
  const [otdrTrace, setOtdrTrace] = useState<OTDRTraceResponse>(() =>
    traceLocalOTDR('CAB-F-03', 420, DEFAULT_CONFIG)
  );
  const [selectedBuilding, setSelectedBuilding] = useState<Building | null>(null);
  const [showChambers, setShowChambers] = useState(true);
  const [showDrops, setShowDrops] = useState(true);
  const [showBoq, setShowBoq] = useState(false);

  const traceableCables = useMemo(
    () => plan.cables.filter((c) => c.tier === 'FEEDER' || c.tier === 'DISTRIBUTION'),
    [plan.cables]
  );

  const activeCable = useMemo(
    () => traceableCables.find((c) => c.id === selectedCableId) ?? traceableCables[0],
    [traceableCables, selectedCableId]
  );

  useEffect(() => {
    let cancelled = false;
    fetchPlan(config).then((res) => {
      if (!cancelled) setPlan(res);
    });
    return () => {
      cancelled = true;
    };
  }, [config]);

  useEffect(() => {
    if (mode !== 'otdr' || !activeCable) return;
    let cancelled = false;
    fetchOTDRTrace(activeCable.id, otdrDistanceM, config).then((res) => {
      if (!cancelled) setOtdrTrace(res);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, activeCable, otdrDistanceM, config]);

  // Choreograph live map camera, GPON config, and OTDR state per StoryMap chapter
  useEffect(() => {
    if (!storyActive) return;
    const ch = STORY_CHAPTERS[storyChapter] ?? STORY_CHAPTERS[0];
    setMode(ch.mode);
    setShowChambers(ch.showChambers);
    setShowDrops(ch.showDrops);
    setSelectedBuilding(null);
    if (ch.configPatch) {
      setConfig((prev) => ({ ...prev, ...ch.configPatch }));
    }
    if (ch.otdrCableId) {
      setSelectedCableId(ch.otdrCableId);
    }
    if (typeof ch.otdrDistanceM === 'number') {
      setOtdrDistanceM(ch.otdrDistanceM);
    }
    setCameraTarget({ ...ch.camera });
  }, [storyActive, storyChapter]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (storyActive) {
        if (e.key === 'ArrowRight') {
          setStoryChapter((i) => (i + 1) % STORY_CHAPTERS.length);
          return;
        }
        if (e.key === 'ArrowLeft') {
          setStoryChapter((i) => (i - 1 + STORY_CHAPTERS.length) % STORY_CHAPTERS.length);
          return;
        }
        if (e.key === 'Escape') {
          setStoryActive(false);
          return;
        }
      }
      if (e.key === '1') {
        setStoryActive(false);
        setMode('planner');
      } else if (e.key === '2') {
        setStoryActive(false);
        setMode('otdr');
      } else if (e.key === 'Escape') {
        setSelectedBuilding(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [storyActive]);

  const handleClickCableInOtdr = useCallback((cable: FTTHCable) => {
    setSelectedCableId(cable.id);
    setOtdrDistanceM(Math.round(cable.lengthM * 0.52));
  }, []);

  const engineLabel =
    plan.engineMode === 'go-postgis'
      ? 'Go + PostGIS'
      : plan.engineMode === 'go-memory'
        ? 'Go Spatial Engine'
        : 'Static Edge · BDNB+IGN';

  const activeLatency = mode === 'otdr' ? otdrTrace.computeTimeMs : plan.computeTimeMs;

  return (
    <div className="app-shell">
      <FtthMap
        plan={plan}
        mode={mode}
        otdrTrace={mode === 'otdr' ? otdrTrace : null}
        showChambers={showChambers}
        showDrops={showDrops}
        cameraTarget={cameraTarget}
        onSelectBuilding={(b) => {
          if (storyActive) setStoryActive(false);
          setSelectedBuilding(b);
        }}
        onClickCableInOtdr={handleClickCableInOtdr}
      />

      {/* Slim Top Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-dot" />
          <div>
            <div className="brand-name">OptiGrid</div>
            <div className="brand-sub">BDNB + MagOSM NRO + IGN · Courbevoie 92026</div>
          </div>
        </div>

        {!storyActive && (
          <nav className="mode-switch" aria-label="Workspace mode">
            <button
              className={`mode-btn ${mode === 'planner' ? 'active' : ''}`}
              onClick={() => setMode('planner')}
            >
              <Network size={14} />
              <span>1 · FTTH Planner &amp; BOQ</span>
            </button>
            <button
              className={`mode-btn ${mode === 'otdr' ? 'active-otdr' : ''}`}
              onClick={() => setMode('otdr')}
            >
              <Activity size={14} />
              <span>2 · OTDR Fault Tracer</span>
            </button>
          </nav>
        )}

        <div className="topbar-right">
          <div className="telemetry-pill" title="Live Spatial Engine Latency">
            <Cpu size={13} />
            <span>{engineLabel}</span>
            <span className="latency-val">{activeLatency.toFixed(2)} ms</span>
          </div>
          {storyActive ? (
            <button className="export-btn" onClick={() => setStoryActive(false)}>
              <Compass size={13} />
              <span>Explore Live</span>
            </button>
          ) : (
            <>
              <button
                className="story-replay-btn"
                onClick={() => {
                  setStoryChapter(0);
                  setStoryActive(true);
                }}
                title="Replay 6-chapter guided StoryMap"
              >
                <BookOpen size={13} />
                <span>StoryMap</span>
              </button>
              <button className="export-btn" onClick={() => downloadGraceTHD(plan)}>
                <Download size={13} />
                <span>GraceTHD JSON</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Guided 6-Chapter StoryMap Overlay */}
      {storyActive && (
        <StoryTour
          chapterIndex={storyChapter}
          totalBuildings={plan.summary.totalBuildings}
          totalHomes={plan.summary.totalHomesPassed}
          totalFiberKm={
            (plan.summary.totalFeederM + plan.summary.totalDistributionM + plan.summary.totalDropM) / 1000
          }
          onChangeChapter={setStoryChapter}
          onExitStory={() => setStoryActive(false)}
        />
      )}

      {/* Left Engineering Sidebar (Explorer Mode) */}
      {!storyActive && (
      <aside className="sidebar">
        {mode === 'planner' ? (
          <>
            <div className="panel-section">
              <div className="section-title">GPON Engineering Parameters</div>

              <div className="control-grid">
                <div>
                  <label className="ctrl-label">GPON Class</label>
                  <div className="seg-group">
                    {(['B+', 'C+'] as const).map((cls) => (
                      <button
                        key={cls}
                        className={`seg-btn ${config.gponClass === cls ? 'active' : ''}`}
                        onClick={() => setConfig((c) => ({ ...c, gponClass: cls }))}
                      >
                        {cls} ({cls === 'B+' ? '28dB' : '32dB'})
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="ctrl-label">PLC Splitter</label>
                  <div className="seg-group">
                    {(['1:32', '1:64'] as const).map((ratio) => (
                      <button
                        key={ratio}
                        className={`seg-btn ${config.splitterRatio === ratio ? 'active' : ''}`}
                        onClick={() => setConfig((c) => ({ ...c, splitterRatio: ratio }))}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="slider-row">
                <div className="slider-head">
                  <span>Underground Trenching Cost</span>
                  <span className="mono-val">€{config.trenchCostPerM}/m</span>
                </div>
                <input
                  type="range"
                  min={45}
                  max={160}
                  step={5}
                  value={config.trenchCostPerM}
                  onChange={(e) => setConfig((c) => ({ ...c, trenchCostPerM: Number(e.target.value) }))}
                />
              </div>

              <div className="slider-row">
                <div className="slider-head">
                  <span>Aerial Share (Drop/Dist.)</span>
                  <span className="mono-val">{config.aerialSharePct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={config.aerialSharePct}
                  onChange={(e) => setConfig((c) => ({ ...c, aerialSharePct: Number(e.target.value) }))}
                />
              </div>
            </div>

            <div className="panel-section">
              <div className="section-title">Optical Budget &amp; Rollout KPIs</div>
              <div className="kpi-grid">
                <div className="kpi-card">
                  <span className="kpi-label">Homes Passed</span>
                  <span className="kpi-num">{plan.summary.totalHomesPassed.toLocaleString()}</span>
                  <span className="kpi-sub">{plan.summary.totalBuildings} buildings</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">Cost / Home Passed</span>
                  <span className="kpi-num accent-cyan">€{plan.summary.costPerHomePassedEur.toFixed(0)}</span>
                  <span className="kpi-sub">CAPEX €{(plan.summary.totalCapexEur / 1000).toFixed(0)}k</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">Total Fiber Deployed</span>
                  <span className="kpi-num">{plan.summary.totalFiberKm.toFixed(2)} km</span>
                  <span className="kpi-sub">F {(plan.summary.totalFeederM / 1000).toFixed(1)} · D {(plan.summary.totalDistributionM / 1000).toFixed(1)}</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">Max Optical Loss</span>
                  <span className={`kpi-num ${plan.summary.failCount > 0 ? 'accent-red' : 'accent-green'}`}>
                    {plan.summary.maxLoss1310Db.toFixed(2)} dB
                  </span>
                  <span className="kpi-sub">
                    {plan.summary.passCount} Pass · {plan.summary.marginalCount} Warn · {plan.summary.failCount} Fail
                  </span>
                </div>
              </div>
            </div>

            <div className="panel-section">
              <div className="section-head-row">
                <span className="section-title">Bill of Quantities (BOQ)</span>
                <button className="link-btn" onClick={() => setShowBoq((v) => !v)}>
                  {showBoq ? 'Compact' : 'Expand All'}
                </button>
              </div>
              <div className="boq-list">
                {(showBoq ? plan.boq : plan.boq.slice(0, 4)).map((item) => (
                  <div key={item.item} className="boq-row">
                    <div>
                      <div className="boq-name">{item.item}</div>
                      <div className="boq-qty">
                        {item.quantity.toLocaleString()} {item.unit} × €{item.unitCostEur}
                      </div>
                    </div>
                    <div className="boq-cost">€{Math.round(item.totalCostEur).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="panel-section">
              <div className="section-title">OTDR Fault Localization</div>
              <label className="ctrl-label">Target Fiber Span (or click any cable on map)</label>
              <select
                className="select-input"
                value={activeCable?.id ?? ''}
                onChange={(e) => {
                  const next = traceableCables.find((c) => c.id === e.target.value);
                  if (next) {
                    setSelectedCableId(next.id);
                    setOtdrDistanceM(Math.round(next.lengthM * 0.5));
                  }
                }}
              >
                {traceableCables.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.tier}] {c.code} ({c.fiberCount}F · {Math.round(c.lengthM)}m)
                  </option>
                ))}
              </select>

              <div className="slider-row">
                <div className="slider-head">
                  <span>OTDR Break Distance</span>
                  <span className="mono-val accent-red">
                    {Math.round(otdrTrace.faultDistanceM)} m / {Math.round(otdrTrace.totalSpanLengthM)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={Math.max(50, Math.round(activeCable?.lengthM ?? 500))}
                  step={10}
                  value={Math.min(otdrDistanceM, Math.round(activeCable?.lengthM ?? 500))}
                  onChange={(e) => setOtdrDistanceM(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="panel-section">
              <OtdrChart
                samples={otdrTrace.traceCurve}
                faultDistanceM={otdrTrace.faultDistanceM}
                cableCode={otdrTrace.cableCode}
              />
            </div>

            <div className="panel-section">
              <div className="section-title">Outage Blast Radius &amp; Dispatch</div>
              <div className="kpi-grid">
                <div className="kpi-card danger-card">
                  <span className="kpi-label">Impacted Subscribers</span>
                  <span className="kpi-num accent-red">{otdrTrace.affectedHomes}</span>
                  <span className="kpi-sub">{otdrTrace.affectedBuildingIds.length} buildings offline</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">Est. Splice MTTR</span>
                  <span className="kpi-num">{otdrTrace.estimatedRepairHours} hrs</span>
                  <span className="kpi-sub">
                    {otdrTrace.protectionRingActive ? 'Ring Protection Active' : 'No Redundant Ring'}
                  </span>
                </div>
              </div>

              <div className="dispatch-box">
                <div className="dispatch-row">
                  <MapPin size={14} className="accent-amber" />
                  <div>
                    <div className="dispatch-title">
                      Dispatch to Chamber {otdrTrace.nearestChamber.code} ({otdrTrace.nearestChamber.chamberType})
                    </div>
                    <div className="dispatch-sub">
                      {otdrTrace.nearestChamber.streetName} · {Math.round(otdrTrace.distanceToChamberM)}m from break
                    </div>
                  </div>
                </div>
                <div className="dispatch-row">
                  <Wrench size={14} className="accent-cyan" />
                  <div className="dispatch-sub mono-dim">
                    Break GPS: {otdrTrace.faultCoord[1].toFixed(5)}°N, {otdrTrace.faultCoord[0].toFixed(5)}°E
                  </div>
                </div>
              </div>

              {otdrTrace.affectedCriticalSites.length > 0 && (
                <div className="sla-alert">
                  <ShieldAlert size={15} />
                  <div>
                    <div className="sla-title">Tier-1 SLA Critical Sites Affected</div>
                    {otdrTrace.affectedCriticalSites.map((s) => (
                      <div key={s} className="sla-item">
                        • {s}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* Layer Toggles */}
        <div className="panel-footer">
          <label className="toggle-chip">
            <input type="checkbox" checked={showChambers} onChange={(e) => setShowChambers(e.target.checked)} />
            <Layers size={12} />
            <span>Chambers ({plan.chambers.length})</span>
          </label>
          <label className="toggle-chip">
            <input type="checkbox" checked={showDrops} onChange={(e) => setShowDrops(e.target.checked)} />
            <Radio size={12} />
            <span>Drop Fibers</span>
          </label>
        </div>
      </aside>
      )}

      {/* Building Optical Waterfall Inspector */}
      {!storyActive && selectedBuilding && (
        <OpticalWaterfall building={selectedBuilding} onClose={() => setSelectedBuilding(null)} />
      )}

      {/* Compact Legend */}
      <div className="map-legend">
        {mode === 'planner' ? (
          <>
            <span><i style={{ background: '#e879f9' }} />Feeder (72–144F)</span>
            <span><i style={{ background: '#22d3ee' }} />Distribution (24–48F)</span>
            <span><i style={{ background: '#10b981' }} />Budget Pass</span>
            <span><i style={{ background: '#f59e0b' }} />Marginal</span>
            <span><i style={{ background: '#f43f5e' }} />Budget Fail</span>
            <span><i style={{ background: '#38bdf8' }} />SLA Critical</span>
          </>
        ) : (
          <>
            <span><i style={{ background: '#f43f5e' }} />Outage Blast Radius</span>
            <span><i style={{ background: '#facc15' }} />SLA Critical Impacted</span>
            <span><i style={{ background: '#10b981' }} />Healthy Fiber</span>
            <span><i style={{ background: '#fbbf24' }} />Dispatch Chamber</span>
          </>
        )}
      </div>

      {/* Subtle hint pill */}
      {!storyActive && !selectedBuilding && (
        <div className="hint-pill">
          <AlertTriangle size={12} />
          <span>
            {mode === 'planner'
              ? 'Click any 3D building to inspect its GPON Optical Link Budget'
              : 'Click any Feeder or Distribution cable to simulate a fiber cut'}
          </span>
        </div>
      )}
    </div>
  );
}
export default App;
