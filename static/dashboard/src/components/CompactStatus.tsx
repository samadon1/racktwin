import React from 'react';
import type { BlastRadiusResult, FacilityState } from '../../../../src/types';
import { TONE_COLOR, VERDICT_LABEL, verdictTone } from '../ui';

/**
 * The Confluence macro view: a live status card that sits inside a runbook page, so the person
 * following the procedure sees the hall's real state before they close a valve.
 */
export const CompactStatus: React.FC<{ state: FacilityState; blast: BlastRadiusResult }> = ({
  state,
  blast,
}) => {
  const color = TONE_COLOR[verdictTone(blast.verdict)];
  const worst = blast.contingencies.find((c) => !c.survivable);

  return (
    <div className="compact" style={{ '--card-tone': color } as React.CSSProperties}>
      <div className="compact-head">
        <div>
          <div className="micro-label">RackTwin · {state.facilityId}</div>
          <div className="compact-title">{blast.headline}</div>
        </div>
        <div className="compact-score">
          <span className="score-figure mono" style={{ color }}>
            {blast.shipConfidenceScore}
          </span>
          <span className={`verdict-tag mono ${blast.verdict}`}>{VERDICT_LABEL[blast.verdict]}</span>
        </div>
      </div>

      <div className="compact-zones">
        {blast.zoneThermal.map((z) => {
          const available = z.suppliedKw + z.spareKw;
          const pct = available > 0 ? Math.min(100, (z.heatLoadKw / available) * 100) : 100;
          return (
            <div key={z.zone} className="compact-zone">
              <div className="item-top">
                <span className="mono item-key">{z.zone}</span>
                <span className={`mono item-meta ${z.deficitKw > 0 ? 'hot' : ''}`}>
                  {z.deficitKw > 0
                    ? `${z.deficitKw} kW uncooled`
                    : `${z.heatLoadKw} of ${available} kW cooling used`}
                </span>
              </div>
              <div className="tele-bar">
                <div
                  className="tele-bar-fill"
                  style={{ width: `${pct}%`, background: z.deficitKw > 0 ? '#ff3b30' : '#d4d4d8' }}
                />
              </div>
            </div>
          );
        })}
        {blast.busLoads.map((b) => (
          <div key={b.busId} className="compact-zone">
            <div className="item-top">
              <span className="mono item-key">{b.busId}</span>
              <span className={`mono item-meta ${b.status !== 'nominal' ? 'hot' : ''}`}>
                {b.status === 'offline'
                  ? 'OFFLINE'
                  : `${b.loadKw} of ${b.continuousLimitKw} kW continuous`}
              </span>
            </div>
            <div className="tele-bar">
              <div
                className="tele-bar-fill"
                style={{
                  width: `${Math.min(100, b.loadPct)}%`,
                  background: b.loadPct > 100 || b.status !== 'nominal' ? '#ff3b30' : '#d4d4d8',
                }}
              />
            </div>
          </div>
        ))}
      </div>

      {blast.blockers.length > 0 ? (
        <div className="blocker-box">
          <div className="micro-label hot">Do not proceed · {blast.blockers.length}</div>
          <ul>
            {blast.blockers.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      ) : (
        worst && (
          <div className="blocker-box caution">
            <div className="micro-label warm">Before you isolate {worst.componentId}</div>
            <ul>
              <li>{worst.summary}</li>
            </ul>
          </div>
        )
      )}
    </div>
  );
};
