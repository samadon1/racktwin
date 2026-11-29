import React from 'react';
import type { BlastRadiusResult, FacilityState } from '../../../../src/types';
import type { TwgStatus } from '../bridge';
import { AdvisoryList, JiraList, RunbookList } from './Links';

interface Props {
  state: FacilityState;
  blast: BlastRadiusResult;
  twg: TwgStatus;
  syncing: boolean;
  /** False for viewers and while a request is in flight: these buttons change the live hall. */
  canOperate: boolean;
  onSyncTwg: () => void;
  onSimulate: (componentId: string) => void;
  onSelect: (componentId: string) => void;
}

/** The hall-wide picture: what is blocking, what would break next, and the linked work. */
export const ImpactPanel: React.FC<Props> = ({
  state,
  blast,
  twg,
  syncing,
  canOperate,
  onSyncTwg,
  onSimulate,
  onSelect,
}) => {
  const faulted = blast.impactedJiraIssues.length > 0;
  const issues = faulted ? blast.impactedJiraIssues : state.jiraIssues;
  const runbooks = blast.relevantRunbooks.length > 0 ? blast.relevantRunbooks : state.confluenceRunbooks;
  const advisories =
    blast.relevantAdvisories.length > 0 ? blast.relevantAdvisories : state.dcimAdvisories;

  // Worst first: the failures that take racks down, then by how low the score would fall.
  const ranked = [...blast.contingencies].sort(
    (a, b) =>
      Number(a.survivable) - Number(b.survivable) || a.shipConfidenceScore - b.shipConfidenceScore
  );

  return (
    <>
      {blast.blockers.length > 0 && (
        <div className="blocker-box">
          <div className="micro-label hot">Blocking conditions · {blast.blockers.length}</div>
          <ul>
            {blast.blockers.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      )}

      <section>
        <div className="section-hdr">
          <span className="micro-label">If one more thing fails</span>
          <span className="mono section-count">N-1 analysis</span>
        </div>
        <div className="list-group">
          {blast.contingencies.length === 0 && (
            <div className="list-item empty">Nothing left in service to lose.</div>
          )}
          {ranked.map((c) => (
            <div key={c.componentId} className={`list-item contingency ${c.survivable ? '' : 'bad'}`}>
              <div className="cont-main">
                <button type="button" className="link-btn mono item-key" onClick={() => onSelect(c.componentId)}>
                  <span className={`dot ${c.survivable ? 'dot-nominal' : 'dot-crit'}`} />
                  {c.componentId}
                </button>
                <span className={`chip ${c.survivable ? 'ok' : 'bad'}`}>
                  {c.survivable
                    ? 'Survivable'
                    : `${c.criticalRackIds.length} ${c.criticalRackIds.length === 1 ? 'rack' : 'racks'} down`}
                </span>
                <span
                  className={`cont-score mono ${c.survivable ? '' : 'hot'}`}
                  title="Ship confidence if this fails"
                >
                  <small>score</small>
                  {c.shipConfidenceScore}
                </span>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={!canOperate}
                  title="Takes this component out of service in the live hall"
                  onClick={() => onSimulate(c.componentId)}
                >
                  Take offline
                </button>
              </div>
              <div className="item-body dim">{c.summary}</div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">{faulted ? 'Jira work in the blast radius' : 'Linked Jira work'}</span>
          <span className="mono section-count">{issues.length}</span>
        </div>
        <JiraList issues={issues} />
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">Confluence runbooks</span>
          <span className="mono section-count">{runbooks.length}</span>
        </div>
        <RunbookList runbooks={runbooks} />
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">DCIM advisories · Teamwork Graph</span>
          <button type="button" className="mini-btn" onClick={onSyncTwg} disabled={syncing || !canOperate}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
        <div className={`twg-status ${twg.connectorConnected ? 'ok' : ''}`}>
          <span className={`dot ${twg.connectorConnected ? 'dot-nominal' : 'dot-warn'}`} />
          <span>{twg.message}</span>
        </div>
        <AdvisoryList advisories={advisories} />
      </section>
    </>
  );
};
