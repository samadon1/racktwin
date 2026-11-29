import React from 'react';
import type { BlastRadiusResult, FacilityState } from '../../../../src/types';
import { MODEL } from '../../../../src/simulation';
import { openExternalUrl } from '../bridge';
import {
  TONE_COLOR,
  VERDICT_LABEL,
  isLiveUrl,
  severityTone,
  signed,
  useTween,
  verdictTone,
} from '../ui';

interface Props {
  state: FacilityState;
  blast: BlastRadiusResult;
  selectedId: string;
  /** True for viewers and while a request is in flight. */
  busy: boolean;
  /** Hold buttons stay usable for viewers: placing a hold only ever closes the gate. */
  holdBusy: boolean;
  onSelect: (id: string) => void;
  onCreateHold: () => void;
  onReleaseHold: (issueKey: string) => void;
  /** Opens the what-fails-next panel. */
  onOpenImpact: () => void;
}

/** A half-dial drawn as three rows of dots; the lit share is how much of the cooling is in use. */
const DotDial: React.FC<{ fraction: number; alert: boolean }> = ({ fraction, alert }) => {
  const rows = [
    { r: 84, n: 19, size: 5 },
    { r: 69, n: 15, size: 4.5 },
    { r: 55, n: 12, size: 4 },
  ];
  const f = Math.max(0, Math.min(1, fraction));
  return (
    <svg viewBox="0 0 190 100" className="dot-dial" aria-hidden="true">
      {rows.flatMap(({ r, n, size }, row) =>
        Array.from({ length: n }, (_, i) => {
          const t = i / (n - 1);
          const angle = Math.PI * (1 - t);
          const lit = t <= f;
          return (
            <circle
              key={`${row}-${i}`}
              cx={95 + r * Math.cos(angle)}
              cy={94 - r * Math.sin(angle)}
              r={size}
              className={lit ? (alert ? 'dial-dot hot' : 'dial-dot lit') : 'dial-dot'}
              // The dial fills as a sweep from left to right, not all at once.
              style={{ transitionDelay: `${Math.round(t * 420)}ms` }}
            />
          );
        })
      )}
    </svg>
  );
};

/** Hexagon centred on (cx, cy), flat sides left and right. */
const hexPoints = (cx: number, cy: number, r: number): string =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');

/**
 * The bottom row. Left: is there enough cooling. Centre, in white: the verdict and why.
 * Right: the racks themselves.
 */
export const BottomDeck: React.FC<Props> = ({
  state,
  blast,
  selectedId,
  busy,
  holdBusy,
  onSelect,
  onCreateHold,
  onReleaseHold,
  onOpenImpact,
}) => {
  const m = blast.metrics;
  const tone = verdictTone(blast.verdict);
  const uncooled = m.uncooledHeatKw > 0;
  const powerBad = !m.powerRedundancyIntact;
  const eta = m.minThrottleEtaMinutes;
  const impactOf = new Map(blast.rackImpacts.map((r) => [r.rackId, r]));
  const used = m.activeCoolingCapacityKw > 0 ? m.totalHallLoadKw / m.activeCoolingCapacityKw : 1;
  const score = useTween(blast.shipConfidenceScore);
  const dialKw = useTween(uncooled ? m.uncooledHeatKw : m.coolingHeadroomKw);
  const peak = useTween(m.peakInletTempC);
  // The single failure that would hurt most, shown while everything is still fine.
  const weakest = [...blast.contingencies].sort(
    (a, b) => a.shipConfidenceScore - b.shipConfidenceScore
  )[0];

  return (
    <div className="deck">
      <section className="deck-card">
        <h2 className="deck-title centered">{uncooled ? 'Uncooled heat' : 'Cooling headroom'}</h2>
        <div className="dial-wrap">
          <DotDial fraction={used} alert={uncooled} />
          <div className="dial-readout">
            <div className="dial-value mono">
              {Math.round(dialKw)}
            </div>
            <div className="dial-unit">kW</div>
          </div>
        </div>
        <div className="deck-foot">
          <span>
            Load: <b className="mono">{m.totalHallLoadKw} of {m.activeCoolingCapacityKw} kW</b>
          </span>
          <span>
            One bus lost:{' '}
            <b className={`mono ${powerBad ? 'hot' : ''}`}>
              {m.singleBusFailoverLoadPct >= 999 ? 'no power' : `${m.singleBusFailoverLoadPct}%`}
            </b>
          </span>
        </div>
      </section>

      <section className={`deck-card verdict-card ${blast.verdict}`}>
        <div className="verdict-main">
          <h2 className="deck-title">Ship confidence</h2>
          <span key={blast.verdict} className={`verdict-flag mono ${blast.verdict}`}>
            {VERDICT_LABEL[blast.verdict]}
          </span>
          <div className="verdict-score mono" style={{ color: tone === 'nominal' ? '#09090b' : TONE_COLOR[tone] }}>
            {Math.round(score)}
            <span className="verdict-of">/100</span>
          </div>
          <p className="verdict-headline">{blast.headline}</p>
        </div>

        <div className="verdict-side">
          <div className="ledger mono" aria-label="How the score is calculated">
            <div className="ledger-line">
              <span>Baseline</span>
              <span>{MODEL.score.base}</span>
            </div>
            {blast.scoreBreakdown.map((f) => (
              <div key={f.label} className="ledger-line">
                <span>{f.label}</span>
                <span className="minus">{signed(f.points)}</span>
              </div>
            ))}
          </div>

          {state.activeHolds.map((h) => (
            <div key={h.id} className="hold-strip">
              <div className="hold-strip-text">
                {isLiveUrl(h.issueUrl) ? (
                  <button type="button" className="link-btn" onClick={() => void openExternalUrl(h.issueUrl)}>
                    Hold {h.issueKey}
                  </button>
                ) : (
                  <span>Hold {h.issueKey}</span>
                )}
                <span className="hold-strip-sub">
                  {h.componentId} · gate locked for{' '}
                  {h.coveredRackIds.map((r) => r.replace('RACK-', '')).join(', ')}
                </span>
              </div>
              <button
                type="button"
                className="deck-btn ghost"
                // A hold with no Jira issue behind it can only be released by someone who may change the hall.
                disabled={holdBusy || (!h.isLive && busy)}
                onClick={() => onReleaseHold(h.issueKey)}
              >
                Release
              </button>
            </div>
          ))}

          {blast.verdict !== 'SHIP' && state.activeHolds.length === 0 && (
            <button type="button" className="deck-btn" onClick={onCreateHold} disabled={holdBusy}>
              Create Jira hold
            </button>
          )}

          {blast.verdict === 'SHIP' && state.activeHolds.length === 0 && weakest && (
            <button type="button" className="weakest" onClick={onOpenImpact}>
              <span className="weakest-label">Weakest point</span>
              <span className="weakest-line">
                <b>{weakest.componentId}</b>
                {weakest.survivable
                  ? ` would be survivable, score ${weakest.shipConfidenceScore}`
                  : ` failing takes ${weakest.criticalRackIds.length} racks down, score ${weakest.shipConfidenceScore}`}
              </span>
              <span className="weakest-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          )}
        </div>
      </section>

      <section className="deck-card rack-card">
        <div className="rack-read">
          <h2 className="deck-title">Rack inlet</h2>
          <div className="rack-peak mono">{peak.toFixed(1)}°</div>
          <div className="rack-sub">Peak · throttle at 30°</div>
          <div className={`rack-eta ${eta !== null ? 'alert' : ''}`}>
            {eta !== null ? `First throttle in ${eta} min` : 'No rack heading to throttle'}
          </div>
        </div>
        <svg viewBox="0 0 196 112" className="rack-hexes" role="group" aria-label="Racks">
          {state.racks.map((rk, i) => {
            const col = i % 4;
            const row = Math.floor(i / 4);
            const cx = 28 + col * 44 + (row === 1 ? 22 : 0);
            const cy = 32 + row * 40;
            const imp = impactOf.get(rk.id);
            const t = severityTone(imp?.severity);
            const temp = imp?.projectedInletTempC ?? rk.baseInletTempC;
            const short = rk.id.replace('RACK-', '');
            return (
              <g
                key={rk.id}
                className={`hex ${t} ${selectedId === rk.id ? 'selected' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`${rk.id}, inlet ${temp.toFixed(1)} degrees`}
                onClick={() => onSelect(rk.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(rk.id);
                  }
                }}
              >
                <title>{`${rk.id} · ${temp.toFixed(1)}°C`}</title>
                <polygon points={hexPoints(cx, cy, 21)} />
                <text x={cx} y={cy - 1} className="hex-id">
                  {short}
                </text>
                <text x={cx} y={cy + 10} className="hex-temp">
                  {temp.toFixed(0)}°
                </text>
              </g>
            );
          })}
        </svg>
      </section>
    </div>
  );
};
