import React from 'react';
import { inletAtMinute } from '../../../../src/simulation';
import type { RackImpact } from '../../../../src/types';
import { TONE_COLOR, severityTone } from '../ui';

interface Props {
  impacts: RackImpact[];
  highlightId?: string | null;
  /** Minutes shown on the x axis. */
  horizon?: number;
}

const W = 320;
const H = 168;
const PAD = { left: 30, right: 44, top: 10, bottom: 22 };

/**
 * Thermal runway: the projected inlet temperature of each rack over the next half hour, drawn
 * from the same first-order model the engine uses for its time-to-throttle numbers.
 */
export const ThermalRunway: React.FC<Props> = ({ impacts, highlightId, horizon = 30 }) => {
  if (impacts.length === 0) return null;

  const throttle = Math.min(...impacts.map((r) => r.maxSafeInletTempC));
  const trip = Math.min(...impacts.map((r) => r.criticalTripTempC));
  const peak = Math.max(...impacts.map((r) => inletAtMinute(r, horizon)));
  const yMin = Math.floor(Math.min(...impacts.map((r) => r.baseInletTempC)) - 1.5);
  const yMax = Math.ceil(Math.max(trip + 1, peak + 1));

  const x = (m: number) => PAD.left + (m / horizon) * (W - PAD.left - PAD.right);
  const y = (t: number) => PAD.top + ((yMax - t) / (yMax - yMin)) * (H - PAD.top - PAD.bottom);

  const steps = Array.from({ length: horizon * 2 + 1 }, (_, i) => i / 2);
  const ordered = [...impacts].sort(
    (a, b) => Number(a.rackId === highlightId) - Number(b.rackId === highlightId)
  );

  // Keep end-of-line labels from overlapping.
  const labelY = new Map<string, number>();
  let last = -Infinity;
  for (const r of [...impacts].sort(
    (a, b) => inletAtMinute(b, horizon) - inletAtMinute(a, horizon)
  )) {
    const want = y(inletAtMinute(r, horizon));
    const placed = Math.max(want, last + 9);
    labelY.set(r.rackId, placed);
    last = placed;
  }

  return (
    <svg
      className="runway"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Projected rack inlet temperature over the next 30 minutes"
    >
      {[0, 10, 20, 30].filter((m) => m <= horizon).map((m) => (
        <g key={m}>
          <line x1={x(m)} x2={x(m)} y1={PAD.top} y2={H - PAD.bottom} className="runway-grid" />
          <text x={x(m)} y={H - 7} textAnchor="middle" className="runway-axis">
            {m === 0 ? 'now' : `${m}m`}
          </text>
        </g>
      ))}
      {[yMin + 2, throttle - 4].filter((t) => t > yMin && t < throttle - 1).map((t) => (
        <text key={t} x={PAD.left - 5} y={y(t) + 3} textAnchor="end" className="runway-axis">
          {t}°
        </text>
      ))}

      {[
        { t: throttle, label: 'throttle', color: TONE_COLOR.warn },
        { t: trip, label: 'trip', color: TONE_COLOR.crit },
      ].map(({ t, label, color }) => (
        <g key={label}>
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(t)}
            y2={y(t)}
            stroke={color}
            strokeWidth={1}
            strokeDasharray="4 3"
            opacity={0.75}
          />
          <text x={PAD.left - 5} y={y(t) + 3} textAnchor="end" className="runway-axis" fill={color}>
            {t}°
          </text>
          <text x={PAD.left + 4} y={y(t) - 3} className="runway-limit" fill={color}>
            {label}
          </text>
        </g>
      ))}

      {ordered.map((r) => {
        const tone = severityTone(r.severity);
        const color = tone === 'nominal' ? '#d4d4d8' : TONE_COLOR[tone];
        const dim = highlightId && highlightId !== r.rackId && impacts.length > 1;
        const d = steps
          .map((m, i) => `${i === 0 ? 'M' : 'L'}${x(m).toFixed(1)},${y(inletAtMinute(r, m)).toFixed(1)}`)
          .join(' ');
        const eta = r.throttleEtaMinutes;
        return (
          <g key={r.rackId} opacity={dim ? 0.42 : 1}>
            <path d={d} fill="none" stroke={color} strokeWidth={dim ? 1.2 : 1.9} />
            {eta !== null && eta > 0 && eta <= horizon && (
              <circle cx={x(eta)} cy={y(r.maxSafeInletTempC)} r={2.6} fill={color} />
            )}
            <text
              x={W - PAD.right + 4}
              y={(labelY.get(r.rackId) ?? 0) + 3}
              className="runway-label"
              fill={color}
            >
              {r.rackId.replace('RACK-', '')}
            </text>
          </g>
        );
      })}
    </svg>
  );
};
