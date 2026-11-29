import React, { useEffect, useState } from 'react';
import type { PipelineGateStatus } from '../bridge';
import { disablePipelineGate, enablePipelineGate, getPipelineGate } from '../bridge';

interface Props {
  appId: string | null;
}

const TOOLS: Array<[name: string, verb: string, what: string]> = [
  ['verify-deployment-window', 'GET', 'Is it safe to deploy this workload here, right now?'],
  ['check-rack-blast-radius', 'GET', 'What breaks if this component goes down?'],
  ['get-facility-telemetry', 'GET', 'Hall state and the single-failure ranking.'],
  ['create-maintenance-hold', 'CREATE', 'Open a Jira hold and lock the gate.'],
  ['release-maintenance-hold', 'UPDATE', 'Release a hold and reopen the gate.'],
];

const STARTERS: Array<[question: string, tool: string]> = [
  ['What happens if we take CRAC-02 offline for maintenance right now?', 'check-rack-blast-radius'],
  ['Is it safe to deploy LLM-Cluster-v4.2 onto RACK-B4?', 'verify-deployment-window'],
  ['What is the weakest single point of failure in the hall?', 'get-facility-telemetry'],
  ['Create a Jira maintenance hold for the CRAC-02 pump seal repair.', 'create-maintenance-hold'],
];

/** How people and agents reach RackTwin outside this page. No canned answers: only what is real. */
export const AgentsPanel: React.FC<Props> = ({ appId }) => {
  const [copied, setCopied] = useState(false);
  const endpoint = `https://mcp.atlassian.com/forge/${appId ?? '<appId>'}`;
  const command = `claude mcp add --transport http racktwin ${endpoint}`;

  const copy = () => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(command).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      },
      // The command is on screen and can be selected by hand when the browser refuses.
      () => undefined
    );
  };

  const [gate, setGate] = useState<PipelineGateStatus | null>(null);
  const [gateBusy, setGateBusy] = useState(false);
  const [gateError, setGateError] = useState('');
  const [confirmRotate, setConfirmRotate] = useState(false);
  useEffect(() => {
    getPipelineGate()
      .then(setGate)
      .catch((err) =>
        setGateError(`Could not read the gate status: ${err instanceof Error ? err.message : String(err)}`)
      );
  }, []);
  const changeGate = (action: () => Promise<PipelineGateStatus>) => {
    setGateBusy(true);
    setGateError('');
    action()
      .then(setGate)
      .catch((err) => setGateError(err instanceof Error ? err.message : String(err)))
      .finally(() => setGateBusy(false));
  };
  const curl = `curl -sS -X POST "${gate?.url ?? '<gate url>'}" \\
  -H "Authorization: Bearer ${gate?.token ?? '$RACKTWIN_TOKEN'}" \\
  -d '{"targetRackOrZone":"RACK-B4","workloadName":"LLM-Cluster-v4.2","additionalPowerKw":12}'`;

  return (
    <>
      <section>
        <div className="section-hdr">
          <span className="micro-label">Rovo agent · RackTwin Commander</span>
          <span className="mono section-count">rovo:agent</span>
        </div>
        <p className="panel-intro">
          Open Rovo Chat, pick <span className="strong">RackTwin Commander</span>, and ask. It answers
          only from tool results, never from memory.
        </p>
        <div className="list-group">
          {STARTERS.map(([q, tool]) => (
            <div key={q} className="list-item">
              <div className="item-body">&ldquo;{q}&rdquo;</div>
              <div className="mono item-meta accent">calls {tool}</div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">Coding agents and CI · MCP</span>
          <span className="mono section-count">rovo:mcp</span>
        </div>
        <p className="panel-intro">
          The same five tools are served over Atlassian MCP, so Claude Code, Cursor or a pipeline gets
          the same verdict a person does. A site admin first enables the tools under Atlassian
          Administration, Apps, Connected apps, RackTwin.
        </p>
        <pre className="code-panel mono">{command}</pre>
        <button type="button" className="mini-btn" onClick={copy}>
          {copied ? 'Copied' : 'Copy command'}
        </button>
        {!appId && (
          <p className="panel-intro dim">
            The app id is filled in automatically when this page runs inside Jira or Confluence.
          </p>
        )}
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">Pipelines · HTTPS gate</span>
          <span className="mono section-count">webtrigger</span>
        </div>
        <p className="panel-intro">
          For CI jobs that cannot sign in through OAuth. One POST with a bearer token returns the
          same verdict. It is read-only: it cannot change the hall or create holds.
        </p>
        {!appId ? (
          <p className="panel-intro dim">Available once the app is installed on a site.</p>
        ) : (
          <>
            {gate?.token && (
              <p className="panel-intro warm">
                Copy this token now. It is shown once and only its hash is stored.
              </p>
            )}
            {gate?.enabled && <pre className="code-panel mono">{curl}</pre>}
            {gateError && <p className="panel-intro hot">{gateError}</p>}
            {gate && gate.canManage === false && (
              <p className="panel-intro dim">
                Only a Jira administrator can create or revoke the pipeline token.
              </p>
            )}
            <div className="btn-row">
              <button
                type="button"
                className="mini-btn"
                disabled={gateBusy || !gate || gate.canManage === false}
                title={gate?.enabled ? 'The current token stops working at once' : undefined}
                onClick={() => {
                  // Rotating cuts off every pipeline using the old token, so it takes two clicks.
                  if (gate?.enabled && !confirmRotate) {
                    setConfirmRotate(true);
                    setTimeout(() => setConfirmRotate(false), 4000);
                    return;
                  }
                  setConfirmRotate(false);
                  changeGate(enablePipelineGate);
                }}
              >
                {gate?.enabled
                  ? confirmRotate
                    ? 'Click again to replace the token'
                    : 'Rotate token'
                  : 'Create pipeline token'}
              </button>
              {gate?.enabled && (
                <button
                  type="button"
                  className="mini-btn"
                  disabled={gateBusy || gate?.canManage === false}
                  onClick={() => changeGate(disablePipelineGate)}
                >
                  Revoke
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <section>
        <div className="section-hdr">
          <span className="micro-label">Tools</span>
          <span className="mono section-count">{TOOLS.length}</span>
        </div>
        <div className="list-group">
          {TOOLS.map(([name, verb, what]) => (
            <div key={name} className="list-item">
              <div className="item-top">
                <span className="mono item-key">{name}</span>
                <span className="mono item-meta">{verb}</span>
              </div>
              <div className="item-body dim">{what}</div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
};
