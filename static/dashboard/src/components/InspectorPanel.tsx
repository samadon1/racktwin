import React from 'react';
import { racksDependingOn } from '../../../../src/simulation';
import type { BlastRadiusResult, FacilityState } from '../../../../src/types';
import { JiraList, RunbookList } from './Links';
import { ThermalRunway } from './ThermalRunway';

interface Props {
  state: FacilityState;
  blast: BlastRadiusResult;
  selectedId: string;
}

/** Everything about the selected component: why it is in the state it is in, and what it touches. */
export const InspectorPanel: React.FC<Props> = ({ state, blast, selectedId }) => {
  const rackImpact = blast.rackImpacts.find((r) => r.rackId === selectedId);
  const dependents = new Set(racksDependingOn(state, selectedId));
  // A rack is charted with its zone neighbours; plant equipment with the racks that depend on it.
  const charted = rackImpact
    ? blast.rackImpacts.filter((r) => r.zone === rackImpact.zone)
    : blast.rackImpacts.filter((r) => dependents.has(r.rackId));
  const moving = charted.some((r) => r.deltaTempC > 0);

  const edges = blast.shockwaveEdges.filter((e) => e.from === selectedId || e.to === selectedId);
  const issues = state.jiraIssues.filter((i) => i.componentIds.includes(selectedId));
  const runbooks = state.confluenceRunbooks.filter((r) => r.componentIds.includes(selectedId));

  const notes = rackImpact
    ? rackImpact.reasons.length > 0
      ? rackImpact.reasons
      : ['Inside its thermal envelope with both power feeds live.']
    : [
        dependents.size > 0
          ? `${dependents.size} rack(s) depend on ${selectedId}: ${[...dependents].map((r) => r.replace('RACK-', '')).join(', ')}.`
          : `No racks depend on ${selectedId}.`,
        ...blast.contingencies
          .filter((c) => c.componentId === selectedId)
          .map((c) => `If it failed now: ${c.summary}`),
      ];

  return (
    <>
      <section>
        <div className="section-hdr">
          <span className="micro-label">Thermal runway · next 30 min</span>
          <span className="mono section-count">{charted.length} racks</span>
        </div>
        <div className="runway-frame">
          <ThermalRunway impacts={charted} highlightId={rackImpact ? selectedId : null} />
          <div className="runway-caption">
            {moving
              ? 'Projected inlet temperature. A dot marks the moment a rack crosses its throttle limit.'
              : 'Flat lines: these racks are at steady state. Fault a component to see them move.'}
          </div>
        </div>
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">Diagnosis</span>
          {rackImpact?.heldBy && <span className="mono section-count hot">HELD · {rackImpact.heldBy}</span>}
        </div>
        <div className="list-group">
          {notes.map((note, i) => (
            <div key={i} className="list-item item-body">
              {note}
            </div>
          ))}
        </div>
      </section>

      {edges.length > 0 && (
        <section>
          <div className="section-hdr">
            <span className="micro-label">Blast-radius edges</span>
            <span className="mono section-count">{edges.length}</span>
          </div>
          <div className="list-group">
            {edges.map((e, i) => (
              <div key={i} className="hop-edge mono">
                <span>
                  {e.from} → {e.to}
                </span>
                <span className={e.severity === 'critical' ? 'hot' : 'warm'}>
                  hop {e.hop} · {e.label}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="section-hdr">
          <span className="micro-label">Jira work on {selectedId}</span>
          <span className="mono section-count">{issues.length}</span>
        </div>
        <JiraList issues={issues} />
      </section>

      {runbooks.length > 0 && (
        <section>
          <div className="section-hdr">
            <span className="micro-label">Runbooks</span>
            <span className="mono section-count">{runbooks.length}</span>
          </div>
          <RunbookList runbooks={runbooks} />
        </section>
      )}
    </>
  );
};
