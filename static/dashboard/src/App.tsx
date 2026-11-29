import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PRESETS } from '../../../src/scenarios';
import type { BlastRadiusResult, ComponentStatus, FacilityState } from '../../../src/types';
import type { DashboardPayload, Snapshot, TwgStatus } from './bridge';
import {
  createHoldTicket,
  detectModuleKey,
  fetchDashboardState,
  releaseHoldTicket,
  resetFacility,
  runPresetScenario,
  seedDemoDataCenter,
  syncTwgAdvisories,
  toggleComponent,
} from './bridge';
import { AgentsPanel } from './components/AgentsPanel';
import { AssetCard } from './components/AssetCard';
import { CompactStatus } from './components/CompactStatus';
import { GatePanel } from './components/GatePanel';
import { IssueImpactCard } from './components/IssueImpactCard';
import { ImpactPanel } from './components/ImpactPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { StatusRail } from './components/StatusRail';
import { SpatialHallCanvas } from './components/SpatialHallCanvas';
import { BottomDeck } from './components/BottomDeck';

type Tab = 'impact' | 'inspector' | 'gate' | 'agents';
const TABS: Array<[Tab, string]> = [
  ['impact', 'Impact'],
  ['inspector', 'Inspector'],
  ['gate', 'Deploy gate'],
  ['agents', 'Agents'],
];
const PRESET_BAR = ['nominal', 'crac-02-offline', 'pdu-b-fault', 'rack-b4-spike', 'cascading-compound'];

export default function App() {
  const [meta, setMeta] = useState<Omit<DashboardPayload, 'state' | 'blast' | 'twg'> | null>(null);
  const [state, setState] = useState<FacilityState | null>(null);
  const [blast, setBlast] = useState<BlastRadiusResult | null>(null);
  const [twg, setTwg] = useState<TwgStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [activePreset, setActivePreset] = useState('nominal');
  const [selectedId, setSelectedId] = useState('CRAC-02');
  // Null shows the short menu; a tab opens its panel over the right column.
  const [tab, setTab] = useState<Tab | null>(null);
  const [gateTarget, setGateTarget] = useState('RACK-B4');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [noticeError, setNoticeError] = useState(false);
  const [issueOnly, setIssueOnly] = useState(false);
  // Counts actions so a background refresh that started before one cannot overwrite its result.
  const actionEpoch = useRef(0);
  const busyRef = useRef(false);

  const apply = (snap: Snapshot) => {
    setState(snap.state);
    setBlast(snap.blast);
  };

  /** A notice is one line on screen. Platform errors can run to a paragraph; the full text is in the app logs. */
  const brief = (text: string): string => (text.length > 180 ? `${text.slice(0, 177).trimEnd()}...` : text);

  /** Runs one backend action, showing its failure instead of leaving the UI silently stale. */
  const run = useCallback(async (label: string, action: () => Promise<string | void>) => {
    setBusy(label);
    busyRef.current = true;
    actionEpoch.current += 1;
    try {
      const message = await action();
      if (typeof message === 'string') {
        setNotice(brief(message));
        setNoticeError(false);
      }
    } catch (err) {
      setNotice(brief(`${label} failed: ${err instanceof Error ? err.message : String(err)}`));
      setNoticeError(true);
    } finally {
      actionEpoch.current += 1;
      busyRef.current = false;
      setBusy(null);
    }
  }, []);

  /**
   * Reads the hall. Holds can be placed from an issue, by Rovo or over MCP while this page is
   * open, so it is read again when the tab regains focus and on a slow timer.
   */
  const load = useCallback((initial: boolean) => {
    if (!initial && busyRef.current) return;
    const epoch = actionEpoch.current;
    fetchDashboardState()
      .then(({ state: s, blast: b, twg: t, ...rest }) => {
        if (!initial && epoch !== actionEpoch.current) return;
        setState(s);
        setBlast(b);
        setTwg(t);
        setMeta(rest);
        if (initial) {
          const faulted = [...s.coolingUnits, ...s.powerBuses, ...s.racks].some(
            (c) => c.status !== 'nominal'
          );
          if (faulted) setActivePreset('custom');
          // Preview only: ?scenario=crac-02-offline&tab=gate opens straight on a state, for
          // screenshots and for linking someone to a specific moment.
          if (rest.runtimeMode === 'local-preview') {
            const params = new URLSearchParams(window.location.search);
            const wantedTab = params.get('tab');
            if (TABS.some(([id]) => id === wantedTab)) setTab(wantedTab as Tab);
            const scenario = params.get('scenario');
            if (scenario && PRESETS[scenario]) {
              void runPresetScenario(scenario).then((snap) => {
                apply(snap);
                setActivePreset(scenario);
                const first = PRESETS[scenario].steps[0];
                if (first) setSelectedId(first[0]);
              });
            }
          }
        }
      })
      .catch((err) => {
        // A failed background refresh keeps the last good view instead of blanking the page.
        if (initial) setLoadError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    const refresh = () => {
      if (document.visibilityState === 'visible') load(false);
    };
    // The issue panel needs none of the dashboard data, so it skips that call entirely.
    void detectModuleKey().then((key) => {
      if (stopped) return;
      if (key === 'racktwin-issue-impact') {
        setIssueOnly(true);
        return;
      }
      load(true);
      timer = window.setInterval(refresh, 20000);
      window.addEventListener('focus', refresh);
      document.addEventListener('visibilitychange', refresh);
    });
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  const issueView = issueOnly || meta?.moduleKey === 'racktwin-issue-impact';
  const widget = meta?.moduleKey === 'racktwin-runbook-widget' || issueView;
  useEffect(() => {
    document.documentElement.classList.toggle('widget-mode', widget);
  }, [widget]);

  if (issueOnly) return <IssueImpactCard />;
  if (loadError) {
    return (
      <div className="workbench boot">
        <span className="mono">RackTwin could not load: {loadError}</span>
      </div>
    );
  }
  if (!state || !blast || !twg || !meta) {
    return (
      <div className="workbench boot">
        <span className="mono">Loading the hall…</span>
      </div>
    );
  }
  if (issueView) return <IssueImpactCard />;
  if (widget) return <CompactStatus state={state} blast={blast} />;

  const handlePreset = (presetId: string) =>
    run('Scenario', async () => {
      const snap = await runPresetScenario(presetId);
      apply(snap);
      setActivePreset(presetId);
      const first = PRESETS[presetId]?.steps[0];
      if (first) setSelectedId(first[0]);
      return presetId === 'nominal' ? '' : `Scenario: ${PRESETS[presetId].label}`;
    });

  const handleToggle = (id: string, next: ComponentStatus) =>
    run('Fault injection', async () => {
      apply(await toggleComponent(id, next));
      setSelectedId(id);
      setActivePreset('custom');
      return next === 'nominal' ? `${id} restored to service` : `${id} ${next.replace('_', ' ')}`;
    });

  const handleReset = () =>
    run('Reset', async () => {
      apply(await resetFacility());
      setActivePreset('nominal');
      return '';
    });

  const handleSeed = () =>
    run('Seeding', async () => {
      const res = await seedDemoDataCenter();
      apply(res);
      if (res.createdJiraCount + res.createdConfluenceCount === 0) return res.notes[0] ?? '';
      const extra = res.notes.length > 0 ? ` (${res.notes.length} skipped)` : '';
      return `Created ${res.createdJiraCount} Jira issues and ${res.createdConfluenceCount} Confluence runbooks${extra}`;
    });

  const handleCreateHold = () =>
    run('Maintenance hold', async () => {
      const componentId =
        [...state.coolingUnits, ...state.powerBuses, ...state.racks].find(
          (c) => c.status !== 'nominal'
        )?.id ?? selectedId;
      const reason = blast.blockers[0] ?? blast.headline;
      const res = await createHoldTicket(componentId, reason);
      apply(res);
      if (res.alreadyHeld) return `${componentId} is already held by ${res.hold.issueKey}.`;
      return res.jiraError
        ? `Gate locked, but Jira refused the issue: ${res.jiraError}`
        : `Hold ${res.hold.issueKey} is active. Gate locked for ${res.hold.coveredRackIds.length} racks.`;
    });

  const handleReleaseHold = (issueKey: string) =>
    run('Release hold', async () => {
      const res = await releaseHoldTicket(issueKey);
      apply(res);
      return res.released ? `Hold ${issueKey} released` : `No active hold ${issueKey}`;
    });

  const handleSyncTwg = () =>
    run('Teamwork Graph sync', async () => {
      const res = await syncTwgAdvisories();
      apply(res);
      setTwg(res.twg);
      return res.twgSync.message;
    });

  const live = meta.runtimeMode === 'forge';
  // Viewers can look and use the gate console, but only project admins change the hall.
  const locked = busy !== null || !meta.canOperate;

  return (
    <div className={`workbench verdict-${blast.verdict}`}>
      <header className="utility-bar">
        <div className="breadcrumb">
          <div className="brand-mark mono">RT</div>
          <span>RackTwin</span>
          <span className="crumb-sep">/</span>
          <span className="crumb-active mono">{state.facilityId}</span>
          <span className={`engine-badge mono ${live ? 'live' : ''}`}>
            {live
              ? state.seeded
                ? `LIVE · ${state.projectKey}`
                : 'LIVE · NOT SEEDED'
              : 'LOCAL PREVIEW'}
          </span>
          {!meta.canOperate && <span className="engine-badge mono">VIEW ONLY</span>}
        </div>

        <div className="segmented" role="group" aria-label="Scenario">
          {PRESET_BAR.map((id) => (
            <button
              key={id}
              type="button"
              className={`seg-btn ${
                activePreset === id ? (id === 'nominal' ? 'active' : 'active-crit') : ''
              }`}
              onClick={() => void handlePreset(id)}
              aria-pressed={activePreset === id}
              disabled={locked}
              title={meta.canOperate ? undefined : 'Changing the hall needs project admin rights'}
            >
              {id === 'cascading-compound' ? 'Compound' : PRESETS[id].label}
            </button>
          ))}
        </div>

        <div className="bar-actions">
          <button
            type="button"
            className="btn-flat btn-solid"
            onClick={() => void handleSeed()}
            disabled={locked || (live && state.seeded)}
            title={
              meta.canOperate
                ? 'Creates real Jira issues and Confluence runbooks on this site'
                : 'Changing the hall needs project admin rights'
            }
          >
            {busy === 'Seeding' ? 'Seeding…' : live && state.seeded ? 'Site seeded' : 'Seed demo data'}
          </button>
          <button
            type="button"
            className="btn-flat"
            onClick={() => void handleReset()}
            disabled={locked}
            title={meta.canOperate ? undefined : 'Changing the hall needs project admin rights'}
          >
            Reset
          </button>
        </div>
      </header>

      <div className={`panes ${tab === null ? '' : 'panel-open'}`}>
        <main className="canvas-pane">
          <SpatialHallCanvas
            state={state}
            blast={blast}
            selectedId={selectedId}
            onSelect={setSelectedId}
            notice={notice}
            noticeError={noticeError}
          />
        </main>

        <StatusRail
          state={state}
          blast={blast}
          selectedId={selectedId}
          busy={locked}
          siteLabel={live ? (state.seeded ? state.projectKey ?? 'Seeded' : 'Not seeded') : 'Local preview'}
          onSelect={setSelectedId}
          onToggle={(id, next) => void handleToggle(id, next)}
        />

        <aside className="right-rail">
          {tab === null ? (
            <>
              <AssetCard
                state={state}
                blast={blast}
                selectedId={selectedId}
                busy={locked}
                onToggle={(id, next) => void handleToggle(id, next)}
              />
              <nav className="menu-card" aria-label="Details">
                {TABS.map(([id, label]) => (
                  <button key={id} type="button" className="menu-row" onClick={() => setTab(id)}>
                    <span>{label}</span>
                    {id === 'impact' && blast.blockers.length > 0 && (
                      <span className="menu-count mono">{blast.blockers.length}</span>
                    )}
                    <span className="menu-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                ))}
              </nav>
            </>
          ) : (
            <section className="detail-panel">
              <header className="detail-head">
                <button
                  type="button"
                  className="detail-back"
                  onClick={() => setTab(null)}
                  aria-label="Back to the menu"
                >
                  ‹
                </button>
                <h2 className="group-title">{TABS.find(([id]) => id === tab)?.[1]}</h2>
              </header>
              <div className="drawer-body">
                {tab === 'impact' && (
                  <ImpactPanel
                    state={state}
                    blast={blast}
                    twg={twg}
                    syncing={busy === 'Teamwork Graph sync'}
                    canOperate={!locked}
                    onSyncTwg={() => void handleSyncTwg()}
                    onSelect={setSelectedId}
                    onSimulate={(id) => void handleToggle(id, 'offline')}
                  />
                )}
                {tab === 'inspector' && (
                  <InspectorPanel state={state} blast={blast} selectedId={selectedId} />
                )}
                {tab === 'gate' && (
                  <GatePanel
                    state={state}
                    revision={blast.evaluatedAt}
                    target={gateTarget}
                    onTargetChange={setGateTarget}
                  />
                )}
                {tab === 'agents' && <AgentsPanel appId={meta.appId} />}
              </div>
            </section>
          )}
        </aside>

        <BottomDeck
          state={state}
          blast={blast}
          selectedId={selectedId}
          busy={locked}
          holdBusy={busy !== null}
          onSelect={setSelectedId}
          onCreateHold={() => void handleCreateHold()}
          onReleaseHold={(key) => void handleReleaseHold(key)}
          onOpenImpact={() => setTab('impact')}
        />
      </div>
    </div>
  );
}
