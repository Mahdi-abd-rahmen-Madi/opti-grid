import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Compass,
  Cpu,
  Network,
  Pause,
  Play,
  Radio,
  Sparkles,
  X,
} from 'lucide-react';
import type { PlanConfig } from '../types/ftth';

export interface StoryCamera {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface StoryChapter {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  accent: string;
  mode: 'planner' | 'otdr';
  camera: StoryCamera;
  configPatch?: Partial<PlanConfig>;
  showChambers: boolean;
  showDrops: boolean;
  otdrCableId?: string;
  otdrDistanceM?: number;
  highlightLabel: string;
  highlightValue: string;
  stack: string[];
}

const AUTO_ADVANCE_MS = 7000;

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    id: 'real-data-overview',
    eyebrow: '01 · REAL FRENCH OPEN DATA',
    title: 'Mapping 24,117 Real Homes Across Courbevoie (92026)',
    body: 'OptiGrid ingests official CSTB BDNB building polygons (Lambert-93 → WGS84), real BAN addresses, dwelling counts, and building heights — paired with a 3,223-node IGN BD TOPO v3 street graph and the real Orange NRO from MagOSM.',
    accent: '#22d3ee',
    mode: 'planner',
    camera: { center: [2.2545, 48.898], zoom: 14.15, pitch: 48, bearing: -14 },
    configPatch: { gponClass: 'B+', splitterRatio: '1:32' },
    showChambers: true,
    showDrops: true,
    highlightLabel: 'Authoritative Datasets',
    highlightValue: '283 CSTB BDNB Buildings · 24,117 Logements · 3,223 IGN Nodes',
    stack: ['CSTB BDNB', 'IGN BD TOPO v3', 'MagOSM NRO', 'PostGIS 16'],
  },
  {
    id: 'nro-feeder-topology',
    eyebrow: '02 · NRO & STREET-GRAPH ROUTING',
    title: 'From the Real Orange NRO to 4 Neighborhood SRO Cabinets',
    body: 'Starting at the real Orange Central Téléphonique Courbevoie (NRO-92026-CRB), the Go spatial engine runs Dijkstra shortest-path routing along actual Courbevoie streets to size 288F Feeder and 48F Distribution cables.',
    accent: '#e879f9',
    mode: 'planner',
    camera: { center: [2.2586, 48.8992], zoom: 15.35, pitch: 54, bearing: 18 },
    configPatch: { gponClass: 'B+', splitterRatio: '1:32' },
    showChambers: true,
    showDrops: false,
    highlightLabel: 'Optical Hierarchy',
    highlightValue: '1 Real NRO → 4 SRO/PM Cabinets → 24 PBOs · 62.75 km Fiber',
    stack: ['Go 1.22 Dijkstra', '288F Feeder', 'GraceTHD Schema'],
  },
  {
    id: 'optical-power-budget',
    eyebrow: '03 · ITU-T G.984 OPTICAL PHYSICS',
    title: 'Stress-Testing 1:64 PLC Splitters Under GPON Class B+',
    body: 'Switching live from 1:32 to 1:64 PLC splitters adds +3.5 dB insertion loss. Every building footprint recalculates 1310nm/1550nm fiber attenuation, fusion splices, APC connectors, and ONT Rx power margin in under 20 ms.',
    accent: '#f59e0b',
    mode: 'planner',
    camera: { center: [2.2485, 48.8955], zoom: 15.05, pitch: 56, bearing: -30 },
    configPatch: { gponClass: 'B+', splitterRatio: '1:64' },
    showChambers: false,
    showDrops: true,
    highlightLabel: 'Live Link Budget',
    highlightValue: 'Class B+ (28 dB Max) · 1:64 Split · Real-Time Margin Check',
    stack: ['ITU-T G.984', '1310nm / 1550nm', 'Optical Waterfall'],
  },
  {
    id: 'otdr-fault-pinpoint',
    eyebrow: '04 · OTDR FIBER-CUT LOCALIZATION',
    title: 'Pinpointing a 420m Feeder Break via Linear Referencing',
    body: 'When an OTDR reports a Fresnel reflection at 420m along Feeder F-NRO01-SRO-92-03, PostGIS ST_LineInterpolatePoint pinpoints the exact GPS break coordinate and dispatches field crews to the nearest L3T telecom chamber (198m away).',
    accent: '#f43f5e',
    mode: 'otdr',
    camera: { center: [2.2618, 48.9006], zoom: 15.25, pitch: 50, bearing: -10 },
    configPatch: { gponClass: 'B+', splitterRatio: '1:32' },
    showChambers: true,
    showDrops: true,
    otdrCableId: 'CAB-F-03',
    otdrDistanceM: 420,
    highlightLabel: 'Field Dispatch',
    highlightValue: 'Break @ 420m → Nearest Chamber CH-92026-18 (L3T · BD DE VERDUN)',
    stack: ['ST_LineInterpolatePoint', '1550nm OTDR', 'L2T / L3T Chambers'],
  },
  {
    id: 'blast-radius-sla',
    eyebrow: '05 · BLAST RADIUS & TIER-1 SLA',
    title: 'Tracing 4,923 Impacted Subscribers & Critical SLA Towers',
    body: 'Traversing the directed optical graph downstream instantly illuminates 71 offline BDNB buildings across Bécon-les-Bruyères, estimates 5.5 hrs splice MTTR, and flags Tier-1 SLA high-rise backhaul sites in gold.',
    accent: '#fb7185',
    mode: 'otdr',
    camera: { center: [2.2642, 48.9016], zoom: 14.65, pitch: 52, bearing: 16 },
    configPatch: { gponClass: 'B+', splitterRatio: '1:32' },
    showChambers: true,
    showDrops: true,
    otdrCableId: 'CAB-F-03',
    otdrDistanceM: 420,
    highlightLabel: 'Outage Impact',
    highlightValue: '4,923 Subscribers · 71 Buildings · Tier-1 SLA Flagged',
    stack: ['Directed BFS', 'SLA Escalation', 'MTTR Estimation'],
  },
  {
    id: 'explore-live-oss',
    eyebrow: '06 · INTERACTIVE FTTH & OSS PLATFORM',
    title: 'Self-Hosted Go + PostGIS + MapLibre GL 5 — Ready to Explore',
    body: 'Exit the StoryMap anytime to tune GPON classes, trenching CAPEX, click any 3D BDNB building for its optical waterfall, click any fiber span to simulate an OTDR cut, or export GraceTHD-inspired JSON.',
    accent: '#10b981',
    mode: 'planner',
    camera: { center: [2.2545, 48.898], zoom: 14.2, pitch: 46, bearing: -14 },
    configPatch: { gponClass: 'B+', splitterRatio: '1:32' },
    showChambers: true,
    showDrops: true,
    highlightLabel: 'Interactive Controls',
    highlightValue: 'Keys 1–2 Switch Modes · Click 3D Buildings · GraceTHD Export',
    stack: ['Go + PostGIS', 'MapLibre GL 5', 'React 19', 'Docker + Caddy'],
  },
];

function ChapterIcon({ id }: { id: string }) {
  if (id === 'real-data-overview') return <Network size={15} />;
  if (id === 'nro-feeder-topology') return <Radio size={15} />;
  if (id === 'optical-power-budget') return <Cpu size={15} />;
  if (id === 'otdr-fault-pinpoint') return <Activity size={15} />;
  if (id === 'blast-radius-sla') return <AlertTriangle size={15} />;
  return <Sparkles size={15} />;
}

interface StoryTourProps {
  chapterIndex: number;
  totalBuildings: number;
  totalHomes: number;
  totalFiberKm: number;
  onChangeChapter: (index: number) => void;
  onExitStory: () => void;
}

export function StoryTour({
  chapterIndex,
  totalBuildings,
  totalHomes,
  totalFiberKm,
  onChangeChapter,
  onExitStory,
}: StoryTourProps) {
  const [autoPlay, setAutoPlay] = useState(true);
  const baseChapter = STORY_CHAPTERS[chapterIndex] ?? STORY_CHAPTERS[0];
  const fmtHomes = totalHomes.toLocaleString('en-US');
  const fmtBldgs = totalBuildings.toLocaleString('en-US');

  const chapter =
    baseChapter.id === 'real-data-overview'
      ? {
          ...baseChapter,
          title: `Mapping ${fmtHomes} Homes Across ${fmtBldgs} Courbevoie Buildings`,
          highlightValue: `${fmtBldgs} BDNB + IGN Buildings · ${fmtHomes} Logements · 3,223 IGN Road Nodes`,
        }
      : baseChapter.id === 'nro-feeder-topology'
        ? {
            ...baseChapter,
            highlightValue: `1 Real NRO → 4 SRO/PM Cabinets → 48 PBOs · ${totalFiberKm.toFixed(1)} km Fiber`,
          }
        : baseChapter;

  useEffect(() => {
    if (!autoPlay) return;
    const id = window.setTimeout(() => {
      onChangeChapter((chapterIndex + 1) % STORY_CHAPTERS.length);
    }, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(id);
  }, [autoPlay, chapterIndex, onChangeChapter]);

  const goPrev = () => {
    setAutoPlay(false);
    onChangeChapter((chapterIndex - 1 + STORY_CHAPTERS.length) % STORY_CHAPTERS.length);
  };

  const goNext = () => {
    setAutoPlay(false);
    onChangeChapter((chapterIndex + 1) % STORY_CHAPTERS.length);
  };

  return (
    <aside className="story-card" aria-label="OptiGrid Guided StoryMap">
      <div className="story-progress-track">
        {autoPlay ? (
          <div
            key={`${chapter.id}-auto`}
            className="story-progress-fill story-progress-animated"
            style={{
              background: chapter.accent,
              animationDuration: `${AUTO_ADVANCE_MS}ms`,
            }}
          />
        ) : (
          <div
            className="story-progress-fill"
            style={{
              width: `${((chapterIndex + 1) / STORY_CHAPTERS.length) * 100}%`,
              background: chapter.accent,
            }}
          />
        )}
      </div>

      <div className="story-header">
        <div className="story-eyebrow-wrap">
          <span className="story-icon-badge" style={{ background: chapter.accent }}>
            <ChapterIcon id={chapter.id} />
          </span>
          <span className="story-eyebrow" style={{ color: chapter.accent }}>
            {chapter.eyebrow}
          </span>
        </div>

        <button
          type="button"
          className="story-close-btn"
          onClick={onExitStory}
          aria-label="Exit guided story and explore freely"
          title="Explore Freely (Esc)"
        >
          <X size={14} />
        </button>
      </div>

      <div key={chapter.id} className="story-content-fade">
        <h2 className="story-title">{chapter.title}</h2>
        <p className="story-body">{chapter.body}</p>

        <div className="story-highlight">
          <span>{chapter.highlightLabel}</span>
          <strong>{chapter.highlightValue}</strong>
        </div>

        <div className="story-stack-row">
          {chapter.stack.map((tech) => (
            <span key={tech} className="story-tech-pill">
              {tech}
            </span>
          ))}
        </div>
      </div>

      <div className="story-dots" role="tablist" aria-label="Story Chapters">
        {STORY_CHAPTERS.map((ch, idx) => (
          <button
            key={ch.id}
            type="button"
            role="tab"
            aria-selected={idx === chapterIndex}
            aria-label={`Chapter ${idx + 1}: ${ch.title}`}
            className={`story-dot ${idx === chapterIndex ? 'active' : ''}`}
            style={idx === chapterIndex ? { background: chapter.accent } : undefined}
            onClick={() => {
              setAutoPlay(false);
              onChangeChapter(idx);
            }}
          />
        ))}
      </div>

      <div className="story-footer">
        <div className="story-nav-left">
          <button
            type="button"
            className="story-nav-btn"
            onClick={goPrev}
            aria-label="Previous chapter"
            title="Previous (←)"
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="story-nav-btn"
            onClick={() => setAutoPlay((p) => !p)}
            aria-label={autoPlay ? 'Pause story auto-play' : 'Resume story auto-play'}
            title={autoPlay ? 'Pause auto-play' : 'Resume auto-play'}
          >
            {autoPlay ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <button
            type="button"
            className="story-nav-btn"
            onClick={goNext}
            aria-label="Next chapter"
            title="Next (→)"
          >
            <ArrowRight size={14} />
          </button>
          <span className="story-counter">
            {chapterIndex + 1} / {STORY_CHAPTERS.length}
          </span>
        </div>

        <button
          type="button"
          className="story-explore-btn"
          onClick={onExitStory}
        >
          <Compass size={13} />
          <span>Explore Live</span>
        </button>
      </div>
    </aside>
  );
}
