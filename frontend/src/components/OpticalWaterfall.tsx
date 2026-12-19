import { X } from 'lucide-react';
import type { Building } from '../types/ftth';

interface OpticalWaterfallProps {
  building: Building;
  onClose: () => void;
}

export function OpticalWaterfall({ building, onClose }: OpticalWaterfallProps) {
  const { budget } = building;
  const rows = [
    { label: `Fiber (${budget.totalDistanceKm} km @ 1310nm)`, value: budget.fiberLoss1310Db, color: '#38bdf8' },
    { label: 'PLC Optical Splitter', value: budget.splitterLossDb, color: '#a855f7' },
    { label: 'Fusion Splices', value: budget.spliceLossDb, color: '#f59e0b' },
    { label: 'APC Connectors', value: budget.connectorLossDb, color: '#fb7185' },
  ];

  const badgeClass =
    budget.status === 'PASS' ? 'pill-pass' : budget.status === 'MARGINAL' ? 'pill-warn' : 'pill-fail';

  return (
    <div className="inspector-card">
      <div className="inspector-head">
        <div>
          <div className="inspector-title">{building.name}</div>
          <div className="inspector-sub">
            {building.address} · {building.units} units · {building.pboId}
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close inspector">
          <X size={15} />
        </button>
      </div>

      {building.isCritical && (
        <div className="critical-banner">SLA Critical Site: {building.criticalLabel}</div>
      )}

      <div className="waterfall-metrics">
        <div>
          <span className="m-label">Total Loss (1310nm)</span>
          <span className="m-val">{budget.totalLoss1310Db.toFixed(2)} dB</span>
        </div>
        <div>
          <span className="m-label">ONT Rx Power</span>
          <span className="m-val">{budget.ontRxPowerDbm.toFixed(2)} dBm</span>
        </div>
        <div>
          <span className="m-label">Margin ({budget.maxAllowedDb} dB)</span>
          <span className={`status-pill ${badgeClass}`}>
            {budget.margin1310Db >= 0 ? `+${budget.margin1310Db.toFixed(2)}` : budget.margin1310Db.toFixed(2)} dB · {budget.status}
          </span>
        </div>
      </div>

      <div className="waterfall-bars">
        {rows.map((r) => {
          const pct = Math.min(100, (r.value / budget.maxAllowedDb) * 100);
          return (
            <div key={r.label} className="wf-row">
              <div className="wf-row-head">
                <span>{r.label}</span>
                <span className="mono-dim">-{r.value.toFixed(2)} dB</span>
              </div>
              <div className="wf-track">
                <div className="wf-fill" style={{ width: `${pct}%`, background: r.color }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
