import React, { useEffect, useState } from 'react';
import type { IssueImpact } from '../../../../src/issueImpact';
import { fetchIssueImpact, placeHoldFromIssue, releaseHoldFromIssue } from '../bridge';
import { severityTone, TONE_COLOR, VERDICT_LABEL, verdictTone } from '../ui';

const KIND_LABEL: Record<IssueImpact['kind'], string> = {
  hold: 'Active maintenance hold',
  release: 'Deploy gate for this release',
  'what-if': 'If this work starts now',
  none: 'Not linked to the hall',
};

/**
 * The Jira issue panel: what this one issue means for the hall, shown on the issue itself.
 * A maintenance issue gets the blast radius of its component; a release gets the deploy gate.
 */
export const IssueImpactCard: React.FC = () => {
  const [impact, setImpact] = useState<IssueImpact | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const act = (action: () => Promise<IssueImpact>) => {
    setBusy(true);
    setActionError('');
    action()
      .then(setImpact)
      .catch((err) => setActionError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    fetchIssueImpact()
      .then(setImpact)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  if (error) return <div className="compact mono">RackTwin could not load: {error}</div>;
  if (!impact) return <div className="compact mono">Checking the hall…</div>;

  if (impact.kind === 'none') {
    return (
      <div className="compact">
        <div className="micro-label">RackTwin</div>
        <div className="issue-none">
          {impact.headline} Mention a unit, bus or rack in the summary (for example CRAC-02 or
          RACK-B4) and RackTwin will show what the work means for the hall.
        </div>
      </div>
    );
  }

  const color = impact.verdict ? TONE_COLOR[verdictTone(impact.verdict)] : undefined;
  const whatIf = impact.kind === 'what-if' && impact.primaryComponentStatus === 'nominal';

  return (
    <div className="compact" style={{ '--card-tone': color } as React.CSSProperties}>
      <div className="compact-head">
        <div>
          <div className="micro-label">
            RackTwin · {KIND_LABEL[impact.kind]}
            {impact.primaryComponentId && impact.kind !== 'release' ? ` · ${impact.primaryComponentId}` : ''}
          </div>
          <div className="compact-title">{impact.headline}</div>
        </div>
        {impact.verdict && impact.score !== null && (
          <div className="compact-score">
            <span className="score-figure mono" style={{ color }}>
              {impact.score}
            </span>
            <span className={`verdict-tag mono ${impact.verdict}`}>{VERDICT_LABEL[impact.verdict]}</span>
            {whatIf && impact.score !== impact.currentScore && (
              <span className="mono item-meta">now {impact.currentScore}</span>
            )}
          </div>
        )}
      </div>

      {impact.racks.length > 0 && (
        <div className="issue-racks">
          {impact.racks.map((r) => (
            <div key={r.rackId} className="issue-rack">
              <span className="dot" style={{ background: TONE_COLOR[severityTone(r.severity)] }} />
              <span className="mono item-key">{r.rackId}</span>
              <span className={`mono item-meta ${r.inletTempC >= r.throttleLimitC ? 'hot' : ''}`}>
                {r.inletTempC.toFixed(1)}°C
              </span>
              <span className="mono item-meta">
                {r.throttleEtaMinutes !== null ? `throttles in ${r.throttleEtaMinutes} min` : 'within limits'}
              </span>
            </div>
          ))}
        </div>
      )}

      {impact.findings.length > 0 && (
        <div className={`blocker-box ${impact.verdict === 'HOLD_DEPLOY' ? '' : 'caution'}`}>
          <ul>
            {impact.findings.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </div>
      )}

      {actionError && <div className="mono item-meta hot">{actionError}</div>}
      {impact.kind === 'hold' && (
        <div className="btn-row">
          <button type="button" className="mini-btn" disabled={busy} onClick={() => act(releaseHoldFromIssue)}>
            {busy ? 'Releasing…' : 'Release hold'}
          </button>
        </div>
      )}
      {impact.kind === 'what-if' && impact.heldBy && (
        <div className="mono item-meta">
          {impact.primaryComponentId} is already held by {impact.heldBy}.
        </div>
      )}
      {impact.kind === 'what-if' && impact.verdict && impact.verdict !== 'SHIP' && impact.primaryComponentId && !impact.heldBy && (
        <div className="btn-row">
          <button
            type="button"
            className="mini-btn"
            disabled={busy}
            onClick={() => act(() => placeHoldFromIssue(impact.primaryComponentId as string))}
            title="Blocks deployments to the racks that depend on this component until released"
          >
            {busy ? 'Placing hold…' : `Hold deployments while ${impact.primaryComponentId} is worked on`}
          </button>
        </div>
      )}
    </div>
  );
};
