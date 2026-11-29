import React from 'react';
import type {
  BlastRadiusResult,
  ComponentStatus,
  FacilityState,
} from '../../../../src/types';
import type { Tone } from '../ui';
import { severityTone } from '../ui';

interface Props {
  state: FacilityState;
  blast: BlastRadiusResult;
  selectedId: string;
  onToggle: (id: string, next: ComponentStatus) => void;
  busy: boolean;
}

interface AssetView {
  subtitle: string;
  badge: string;
  tone: Tone;
  specs: Array<[string, string]>;
  faulted: boolean;
  faultLabel: string;
  faultStatus: ComponentStatus;
}

/** Works out what to show for whichever component is selected. */
export function describeAsset(
  state: FacilityState,
  blast: BlastRadiusResult,
  id: string
): AssetView | null {
  const crac = state.coolingUnits.find((c) => c.id === id);
  if (crac) {
    const faulted = crac.status !== 'nominal';
    return {
      subtitle: `${crac.vendor} · ${crac.model}`,
      badge: faulted ? crac.status.toUpperCase() : 'IN SERVICE',
      tone: crac.status === 'offline' ? 'crit' : faulted ? 'warn' : 'nominal',
      specs: [
        ['Rated capacity', `${crac.ratedCapacityKw} kW`],
        ['Supply temp', crac.status === 'offline' ? 'no flow' : `${crac.supplyTempC.toFixed(1)}°C`],
        ['Serves', crac.zones.map((z) => z.replace('ZONE-', 'Zone ')).join(' + ')],
        ['Cross-tie limit', crac.crossTieLimitKw > 0 ? `${crac.crossTieLimitKw} kW` : 'none'],
      ],
      faulted,
      faultLabel: 'Take offline',
      faultStatus: 'offline',
    };
  }

  const pdu = state.powerBuses.find((p) => p.id === id);
  if (pdu) {
    const faulted = pdu.status !== 'nominal';
    const load = blast.busLoads.find((b) => b.busId === id);
    return {
      subtitle: pdu.name,
      badge: faulted ? pdu.status.toUpperCase() : 'IN SERVICE',
      tone: pdu.status === 'offline' ? 'crit' : faulted ? 'warn' : 'nominal',
      specs: [
        ['Breaker rating', `${pdu.ratedCapacityKw} kW`],
        ['Continuous limit', `${pdu.ratedCapacityKw * pdu.continuousLoadFactor} kW`],
        ['Carrying now', pdu.status === 'offline' ? '0 kW' : `${load?.loadKw ?? 0} kW`],
        ['If the other bus fails', `${blast.metrics.singleBusFailoverLoadPct}% of limit`],
      ],
      faulted,
      faultLabel: 'Trip bus',
      faultStatus: 'offline',
    };
  }

  const rack = state.racks.find((r) => r.id === id);
  if (rack) {
    const impact = blast.rackImpacts.find((r) => r.rackId === id);
    const faulted = rack.status !== 'nominal';
    const badge =
      impact && impact.thermalState !== 'NOMINAL'
        ? impact.thermalState.replace('_', ' ')
        : impact && impact.powerRedundancy !== 'A+B_DUAL'
        ? impact.powerRedundancy.replace('_', ' ')
        : faulted
        ? rack.status.replace('_', ' ').toUpperCase()
        : 'NOMINAL';
    return {
      subtitle: `${rack.hardwareProfile} · ${rack.workload}`,
      badge,
      tone: severityTone(impact?.severity),
      specs: [
        [
          'Inlet / limit',
          `${(impact?.projectedInletTempC ?? rack.baseInletTempC).toFixed(1)}°C / ${rack.maxSafeInletTempC}°C`,
        ],
        ['Power draw', `${impact?.effectivePowerKw ?? rack.basePowerKw} kW`],
        ['Cooling loops', rack.coolingUnits.join(' + ')],
        [
          'Time to throttle',
          impact?.throttleEtaMinutes != null ? `about ${impact.throttleEtaMinutes} min` : 'never',
        ],
      ],
      faulted,
      faultLabel: 'Inject +14 kW spike',
      faultStatus: 'thermal_spike',
    };
  }
  return null;
}

export const AssetCard: React.FC<Props> = ({ state, blast, selectedId, onToggle, busy }) => {
  const asset = describeAsset(state, blast, selectedId);
  if (!asset) return null;
  const dot = asset.tone === 'crit' ? 'dot-crit' : asset.tone === 'warn' ? 'dot-warn' : 'dot-accent';

  return (
    <div className="selected-asset-card">
      <div className="asset-card-top">
        <div style={{ minWidth: 0 }}>
          <div className="asset-id-title mono">
            <span className={`dot ${dot}`} />
            <span>{selectedId}</span>
          </div>
          <div className="asset-subtitle">{asset.subtitle}</div>
        </div>
        <span className={`status-badge mono ${asset.tone}`}>{asset.badge}</span>
      </div>

      <div className="asset-spec-grid">
        {asset.specs.map(([k, v]) => (
          <div key={k} className="spec-cell">
            <div className="spec-key">{k}</div>
            <div className="spec-val mono">{v}</div>
          </div>
        ))}
      </div>

      <div className="asset-actions-row">
        <button
          type="button"
          className={`btn-flat ${asset.faulted ? 'btn-nominal' : 'btn-crit'}`}
          style={{ flex: 1 }}
          disabled={busy}
          onClick={() => onToggle(selectedId, asset.faulted ? 'nominal' : asset.faultStatus)}
        >
          {asset.faulted ? 'Restore to service' : asset.faultLabel}
        </button>
      </div>
    </div>
  );
};
