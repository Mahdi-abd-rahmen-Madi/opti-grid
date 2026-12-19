import type { OTDRSample } from '../types/ftth';

interface OtdrChartProps {
  samples: OTDRSample[];
  faultDistanceM: number;
  cableCode: string;
}

export function OtdrChart({ samples, faultDistanceM, cableCode }: OtdrChartProps) {
  if (samples.length === 0) return null;

  const width = 330;
  const height = 148;
  const padL = 34;
  const padR = 22;
  const padT = 16;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxX = Math.max(...samples.map((s) => s.distanceKm), 0.1);
  const minY = 0;
  const maxY = 48;

  const toX = (km: number) => padL + (km / maxX) * plotW;
  const toY = (db: number) => padT + plotH - ((db - minY) / (maxY - minY)) * plotH;

  const polylinePoints = samples.map((s) => `${toX(s.distanceKm).toFixed(1)},${toY(s.powerDb).toFixed(1)}`).join(' ');
  const areaPoints = `${toX(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${polylinePoints} ${toX(maxX).toFixed(1)},${(padT + plotH).toFixed(1)}`;
  const faultSample = samples.find((s) => s.eventLabel?.startsWith('Fiber Break'));
  const faultX = toX(faultDistanceM / 1000);

  return (
    <div className="otdr-chart-box">
      <div className="chart-header">
        <span>OTDR 1550nm Backscatter Trace</span>
        <span className="mono-dim">{cableCode}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="otdr-svg" role="img" aria-label="OTDR Backscatter Trace">
        <defs>
          <linearGradient id="otdrFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[10, 20, 30, 40].map((db) => (
          <g key={db}>
            <line x1={padL} y1={toY(db)} x2={width - padR} y2={toY(db)} stroke="rgba(148,163,184,0.14)" strokeDasharray="3 3" />
            <text x={padL - 5} y={toY(db) + 3} textAnchor="end" fontSize="9" fill="#94a3b8">
              {db}dB
            </text>
          </g>
        ))}

        {/* Fault vertical marker */}
        <line x1={faultX} y1={padT} x2={faultX} y2={padT + plotH} stroke="#f43f5e" strokeWidth="1.2" strokeDasharray="3 2" />

        {/* Backscatter area + trace */}
        <polygon points={areaPoints} fill="url(#otdrFill)" />
        <polyline points={polylinePoints} fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeLinejoin="round" />

        {/* Fault Fresnel spike dot */}
        {faultSample && (
          <g>
            <circle cx={toX(faultSample.distanceKm)} cy={toY(faultSample.powerDb)} r="4" fill="#f43f5e" stroke="#fff" strokeWidth="1.2" />
            <text
              x={Math.min(toX(faultSample.distanceKm) + 6, width - 92)}
              y={Math.max(toY(faultSample.powerDb) - 4, padT + 10)}
              fontSize="9"
              fontWeight="600"
              fill="#fda4af"
            >
              Break {(faultDistanceM / 1000).toFixed(2)} km
            </text>
          </g>
        )}

        {/* X axis ticks */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const km = maxX * frac;
          return (
            <text key={frac} x={toX(km)} y={height - 6} textAnchor="middle" fontSize="9" fill="#94a3b8">
              {km.toFixed(2)}km
            </text>
          );
        })}
      </svg>
    </div>
  );
}
