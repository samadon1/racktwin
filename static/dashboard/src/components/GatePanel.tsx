import React, { useEffect, useState } from 'react';
import type { DeploymentWindowCheck, FacilityState } from '../../../../src/types';
import { evaluateMcpGate } from '../bridge';
import { VERDICT_LABEL } from '../ui';

interface Props {
  state: FacilityState;
  /** Changes whenever the facility changes, so the gate re-evaluates. */
  revision: string;
  target: string;
  onTargetChange: (target: string) => void;
}

/**
 * A live console for the deployment gate. It calls the same function a coding agent reaches over
 * MCP, so what you see here is exactly what the agent gets back.
 */
export const GatePanel: React.FC<Props> = ({ state, revision, target, onTargetChange }) => {
  const [workload, setWorkload] = useState('LLM-Cluster-v4.2');
  const [kw, setKw] = useState(12);
  const [runtime, setRuntime] = useState(0);
  const [gate, setGate] = useState<DeploymentWindowCheck | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [gateError, setGateError] = useState('');
  // True from the moment an input changes until its answer arrives, so a verdict for the old
  // inputs is never shown next to the new ones.
  const [pending, setPending] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setPending(true);
    const timer = setTimeout(() => {
      evaluateMcpGate(target, workload, kw, runtime)
        .then((res) => {
          if (cancelled) return;
          setGate(res);
          setGateError('');
          setPending(false);
        })
        .catch((err) => {
          if (cancelled) return;
          // Never leave an old verdict on screen for inputs that were not evaluated.
          setGate(null);
          setGateError(err instanceof Error ? err.message : String(err));
          setPending(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [target, workload, kw, runtime, revision]);

  const targets = ['ALL', 'ZONE-A', 'ZONE-B', ...state.racks.map((r) => r.id)];
  const m = gate?.margins;

  return (
    <>
      <p className="panel-intro">
        Before a pipeline or coding agent deploys, it calls{' '}
        <span className="mono strong">verify-deployment-window</span>. Try it:
      </p>

      <div className="gate-form">
        <label>
          <span className="micro-label">Target</span>
          <select value={target} onChange={(e) => onTargetChange(e.target.value)}>
            {targets.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="micro-label">Workload</span>
          <input value={workload} onChange={(e) => setWorkload(e.target.value)} spellCheck={false} />
        </label>
        <label className="wide">
          <span className="micro-label">
            Additional power · <span className="mono strong">{kw} kW</span>
          </span>
          <input
            type="range"
            min={0}
            max={80}
            step={2}
            value={kw}
            onChange={(e) => setKw(Number(e.target.value))}
          />
        </label>
        <label className="wide">
          <span className="micro-label">Expected runtime</span>
          <select value={runtime} onChange={(e) => setRuntime(Number(e.target.value))}>
            <option value={0}>Right now only</option>
            <option value={4}>4 hours</option>
            <option value={8}>8 hours (covers planned maintenance)</option>
            <option value={24}>24 hours</option>
          </select>
        </label>
      </div>

      {gateError && (
        <div className="gate-verdict HOLD_DEPLOY">
          <div className="item-body">
            The gate could not be reached, so treat this as HOLD DEPLOY. {gateError}
          </div>
        </div>
      )}

      {pending && !gateError && <p className="panel-intro dim">Checking the gate…</p>}

      {gate && !pending && (
        <>
          <div className={`gate-verdict ${gate.verdict}`}>
            <div className="gate-verdict-top">
              <span className={`verdict-tag mono ${gate.verdict}`}>{VERDICT_LABEL[gate.verdict]}</span>
              <span className="mono item-meta">safeToDeploy: {String(gate.safeToDeploy)}</span>
            </div>
            <div className="item-body">{gate.summary}</div>
          </div>

          {m && (
            <div className="asset-spec-grid">
              <div className="spec-cell">
                <div className="spec-key">Peak inlet after deploy</div>
                <div className="spec-val mono">
                  {m.targetPeakInletTempC}°C / {m.inletThrottleLimitC}°C
                </div>
              </div>
              <div className="spec-cell">
                <div className="spec-key">Zone cooling spare</div>
                <div className={`spec-val mono ${m.zoneCoolingSpareKw < 0 ? 'hot' : ''}`}>
                  {m.zoneCoolingSpareKw} kW
                </div>
              </div>
              <div className="spec-cell">
                <div className="spec-key">Single-bus spare</div>
                <div className={`spec-val mono ${m.failoverBusSpareKw < 0 ? 'hot' : ''}`}>
                  {m.failoverBusSpareKw} kW
                </div>
              </div>
              <div className="spec-cell">
                <div className="spec-key">Ship confidence</div>
                <div className="spec-val mono">{gate.shipConfidenceScore}</div>
              </div>
            </div>
          )}
          {gate.plannedMaintenance.length > 0 && (
            <p className="panel-intro dim">
              These margins are for the hall as it is now. The verdict also covers planned
              maintenance on {gate.plannedMaintenance.map((w) => w.componentId).join(', ')} during
              the {gate.expectedRuntimeHours} h runtime.
            </p>
          )}

          {gate.blockers.length > 0 && (
            <div className="blocker-box">
              <div className="micro-label hot">Blockers · {gate.blockers.length}</div>
              <ul>
                {gate.blockers.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          )}
          {gate.cautions.length > 0 && (
            <div className="blocker-box caution">
              <div className="micro-label warm">Check first · {gate.cautions.length}</div>
              <ul>
                {gate.cautions.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          <button type="button" className="mini-btn" onClick={() => setShowJson((v) => !v)}>
            {showJson ? 'Hide' : 'Show'} the raw tool call
          </button>
          {showJson && (
            <pre className="code-panel mono">
              {JSON.stringify(
                {
                  tool: 'verify-deployment-window',
                  input: {
                    targetRackOrZone: gate.targetRackOrZone,
                    workloadName: gate.workloadName,
                    additionalPowerKw: gate.additionalPowerKw,
                    ...(runtime > 0 ? { expectedRuntimeHours: runtime } : {}),
                  },
                  output: {
                    verdict: gate.verdict,
                    safeToDeploy: gate.safeToDeploy,
                    shipConfidenceScore: gate.shipConfidenceScore,
                    summary: gate.summary,
                    blockers: gate.blockers,
                    cautions: gate.cautions,
                    margins: gate.margins,
                    linkedJiraIssues: gate.linkedJiraIssues.map((j) => j.key),
                    activeHolds: gate.activeHolds.map((h) => h.issueKey),
                  },
                },
                null,
                2
              )}
            </pre>
          )}
        </>
      )}
    </>
  );
};
