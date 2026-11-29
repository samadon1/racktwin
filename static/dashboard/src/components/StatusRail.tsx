import React from 'react';
import type { BlastRadiusResult, ComponentStatus, FacilityState } from '../../../../src/types';

interface Props {
  state: FacilityState;
  blast: BlastRadiusResult;
  selectedId: string;
  /** True for viewers and while a request is in flight: the switches change the live hall. */
  busy: boolean;
  /** Where the hall lives: the Jira project it was seeded in, or a note that this is a preview. */
  siteLabel: string;
  onSelect: (id: string) => void;
  onToggle: (id: string, next: ComponentStatus) => void;
}

/** One plant unit: its load, and a switch that takes it out of service or puts it back. */
const UnitRow: React.FC<{
  id: string;
  value: string;
  inService: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onSwitch: () => void;
}> = ({ id, value, inService, selected, disabled, onSelect, onSwitch }) => (
  <div
    role="button"
    tabIndex={0}
    className={`unit-row ${selected ? 'selected' : ''} ${inService ? '' : 'down'}`}
    onClick={onSelect}
    onKeyDown={(e) => {
      // Keys pressed on the switch inside the row belong to the switch.
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect();
      }
    }}
  >
    <span className="unit-name">{id}</span>
    <span className="unit-value mono">{inService ? value : 'Offline'}</span>
    <button
      type="button"
      role="switch"
      aria-checked={inService}
      aria-label={`${id} in service`}
      title={inService ? `Take ${id} out of service` : `Restore ${id} to service`}
      className={`switch ${inService ? 'on' : ''}`}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onSwitch();
      }}
    >
      <span className="switch-knob" />
    </button>
  </div>
);

/** The left column: what the hall is, and the plant that keeps it running. */
export const StatusRail: React.FC<Props> = ({
  state,
  blast,
  selectedId,
  busy,
  siteLabel,
  onSelect,
  onToggle,
}) => {
  const m = blast.metrics;
  const data: Array<[string, string]> = [
    ['Hall', state.facilityId],
    ['Site', siteLabel],
    ['IT load', `${m.totalHallLoadKw} kW`],
    ['Cooling', `${m.activeCoolingCapacityKw} kW`],
  ];

  return (
    <aside className="left-rail">
      <section className="panel-group">
        <h2 className="group-title">Hall data</h2>
        <div className="group-card kv-list">
          {data.map(([k, v]) => (
            <div key={k} className="kv-row">
              <span className="kv-key">{k}:</span>
              <span className="kv-val mono">{v}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel-group">
        <h2 className="group-title">Power &amp; cooling</h2>
        <div className="unit-list">
          {state.powerBuses.map((p) => {
            const load = blast.busLoads.find((b) => b.busId === p.id);
            const up = p.status === 'nominal';
            return (
              <UnitRow
                key={p.id}
                id={p.id}
                value={`${load?.loadKw ?? 0} kW`}
                inService={up}
                selected={selectedId === p.id}
                disabled={busy}
                onSelect={() => onSelect(p.id)}
                onSwitch={() => onToggle(p.id, up ? 'offline' : 'nominal')}
              />
            );
          })}
          {state.coolingUnits.map((c) => {
            const up = c.status === 'nominal';
            return (
              <UnitRow
                key={c.id}
                id={c.id}
                value={`${c.ratedCapacityKw} kW`}
                inService={up}
                selected={selectedId === c.id}
                disabled={busy}
                onSelect={() => onSelect(c.id)}
                onSwitch={() => onToggle(c.id, up ? 'offline' : 'nominal')}
              />
            );
          })}
        </div>
      </section>
    </aside>
  );
};
