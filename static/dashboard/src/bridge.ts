import { computeIssueImpact, type IssueImpact } from '../../../src/issueImpact';
import { applyPreset, placeHold, releaseHold, resetFacility as resetState } from '../../../src/scenarios';
import {
  applyComponentScenario,
  computeBlastRadius,
  evaluateDeploymentWindow,
} from '../../../src/simulation';
import { createInitialFacilityState } from '../../../src/topology';
import type {
  ActiveMaintenanceHold,
  BlastRadiusResult,
  ComponentStatus,
  DeploymentWindowCheck,
  FacilityState,
} from '../../../src/types';

/**
 * One API for the UI, two backends. Inside Jira or Confluence every call goes to the Forge
 * resolver. Opened directly in a browser (npm run dev:ui) the same engine runs in the page, so
 * the whole product can be explored without an Atlassian site. Nothing here fakes a live call:
 * in preview mode links are not live and the UI says so.
 */

export type RuntimeMode = 'forge' | 'local-preview';

export interface TwgStatus {
  readApiReachable: boolean;
  connectorConnected: boolean;
  connectionName: string | null;
  message: string;
}

export interface TwgSyncResult {
  mode: 'live' | 'not_connected' | 'error';
  syncedCount: number;
  rejectedCount: number;
  message: string;
}

export interface Snapshot {
  state: FacilityState;
  blast: BlastRadiusResult;
}

export interface DashboardPayload extends Snapshot {
  twg: TwgStatus;
  contextProjectKey: string | null;
  moduleKey: string;
  /** Whether this user may change the hall (project admin). Always true in local preview. */
  canOperate: boolean;
  runtimeMode: RuntimeMode;
  /** Forge app id, used to show the exact MCP endpoint. Null in local preview. */
  appId: string | null;
}

const PREVIEW_TWG: TwgStatus = {
  readApiReachable: false,
  connectorConnected: false,
  connectionName: null,
  message: 'Local preview: Teamwork Graph is only available once the app is installed on a site.',
};

let runtimeMode: RuntimeMode | null = null;
let forgeAppId: string | null = null;
let forgeModuleKey: string | null = null;
let localState: FacilityState = createInitialFacilityState();

/**
 * @forge/bridge throws as soon as it is imported outside an Atlassian iframe, so it is loaded
 * lazily and only when the page is framed.
 */
const forgeBridge = () => import('@forge/bridge');

/** Forge answers getContext(); a plain browser tab never does. Decided once, then cached. */
async function detectRuntime(): Promise<RuntimeMode> {
  if (runtimeMode) return runtimeMode;
  if (typeof window === 'undefined' || window.parent === window) {
    runtimeMode = 'local-preview';
    return runtimeMode;
  }
  try {
    const { view } = await forgeBridge();
    const context = (await Promise.race([
      view.getContext(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500)),
    ])) as { localId?: string; moduleKey?: string };
    // localId looks like ari:cloud:ecosystem::extension/<appId>/<environmentId>/static/<moduleKey>
    forgeAppId = context.localId?.match(/extension\/([0-9a-f-]{36})\//i)?.[1] ?? null;
    forgeModuleKey = context.moduleKey ?? null;
    runtimeMode = 'forge';
  } catch {
    runtimeMode = 'local-preview';
  }
  return runtimeMode;
}

async function call<T>(name: string, payload: Record<string, unknown>, local: () => T): Promise<T> {
  if ((await detectRuntime()) === 'forge') {
    // Without the metadata option, invoke resolves to the resolver's return value itself.
    const { invoke } = await forgeBridge();
    return (await invoke(name, payload)) as T;
  }
  return local();
}

const snapshot = (
  triggerId: string | null = null,
  status: ComponentStatus | 'nominal' = 'nominal'
): Snapshot => ({ state: localState, blast: computeBlastRadius(localState, triggerId, status) });

export async function openExternalUrl(url: string): Promise<void> {
  if (!url || url.startsWith('#')) return;
  if ((await detectRuntime()) === 'forge') {
    const { router } = await forgeBridge();
    await router.open(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** The preview picks its view from the query string: ?view=widget or ?view=issue. */
function previewModuleKey(): string {
  const view = new URLSearchParams(window.location.search).get('view') ?? '';
  return (
    { widget: 'racktwin-runbook-widget', issue: 'racktwin-issue-impact' }[view] ??
    'racktwin-command-center'
  );
}

/**
 * Which module this frame is, known before any resolver call. Null when Forge did not say, in
 * which case the dashboard call answers it.
 */
export async function detectModuleKey(): Promise<string | null> {
  return (await detectRuntime()) === 'forge' ? forgeModuleKey : previewModuleKey();
}

export async function fetchDashboardState(): Promise<DashboardPayload> {
  const mode = await detectRuntime();
  if (mode === 'forge') {
    const { invoke } = await forgeBridge();
    const res = (await invoke('getDashboardState')) as Omit<
      DashboardPayload,
      'runtimeMode' | 'appId'
    >;
    return {
      ...res,
      moduleKey: forgeModuleKey ?? res.moduleKey,
      runtimeMode: 'forge',
      appId: forgeAppId,
    };
  }
  return {
    ...snapshot(),
    twg: PREVIEW_TWG,
    canOperate: true,
    contextProjectKey: null,
    moduleKey: previewModuleKey(),
    runtimeMode: 'local-preview',
    appId: null,
  };
}

export function runPresetScenario(presetId: string): Promise<Snapshot> {
  return call('applyPresetScenario', { presetId }, () => {
    const res = applyPreset(localState, presetId);
    localState = res.state;
    return snapshot(res.triggerId, res.triggerStatus);
  });
}

export function toggleComponent(componentId: string, status: ComponentStatus): Promise<Snapshot> {
  return call('toggleComponentState', { componentId, status }, () => {
    localState = applyComponentScenario(localState, componentId, status);
    return snapshot(componentId, status);
  });
}

export function resetFacility(): Promise<Snapshot> {
  return call('resetFacility', {}, () => {
    localState = resetState(localState);
    return snapshot();
  });
}

export function seedDemoDataCenter(): Promise<
  Snapshot & {
    createdJiraCount: number;
    createdConfluenceCount: number;
    twgSync: TwgSyncResult;
    notes: string[];
  }
> {
  return call('seedDemoDataCenter', {}, () => ({
    ...snapshot(),
    createdJiraCount: 0,
    createdConfluenceCount: 0,
    twgSync: { mode: 'not_connected' as const, syncedCount: 0, rejectedCount: 0, message: '' },
    notes: [
      'Local preview: nothing was created. Inside Jira this button creates 4 real issues and 2 Confluence runbook pages.',
    ],
  }));
}

export function createHoldTicket(
  componentId: string,
  reason: string
): Promise<Snapshot & { hold: ActiveMaintenanceHold; jiraError: string | null; alreadyHeld?: boolean }> {
  return call('createMaintenanceHold', { componentId, reason }, () => {
    const res = placeHold(localState, {
      id: `hold-${Date.now()}`,
      issueKey: `PREVIEW-${100 + localState.activeHolds.length + 1}`,
      issueUrl: '',
      componentId,
      reason,
      createdAt: new Date().toISOString(),
      isLive: false,
    });
    localState = res.state;
    return { ...snapshot(), hold: res.hold, jiraError: null };
  });
}

export function releaseHoldTicket(
  issueKey: string
): Promise<Snapshot & { released: ActiveMaintenanceHold | null }> {
  return call('releaseMaintenanceHold', { issueKey }, () => {
    const res = releaseHold(localState, issueKey);
    localState = res.state;
    return { ...snapshot(), released: res.released };
  });
}

export function syncTwgAdvisories(): Promise<Snapshot & { twgSync: TwgSyncResult; twg: TwgStatus }> {
  return call('syncTwgAdvisories', {}, () => ({
    ...snapshot(),
    twg: PREVIEW_TWG,
    twgSync: {
      mode: 'not_connected' as const,
      syncedCount: 0,
      rejectedCount: 0,
      message: PREVIEW_TWG.message,
    },
  }));
}

export function evaluateMcpGate(
  targetRackOrZone: string,
  workloadName: string,
  additionalPowerKw: number,
  expectedRuntimeHours = 0
): Promise<DeploymentWindowCheck> {
  return call(
    'evaluateMcpGate',
    { targetRackOrZone, workloadName, additionalPowerKw, expectedRuntimeHours },
    () =>
      evaluateDeploymentWindow(localState, targetRackOrZone, workloadName, additionalPowerKw, {
        runtimeHours: expectedRuntimeHours,
      })
  );
}

/** The Jira issue panel. In local preview, `?view=issue&key=REL-420` picks a sample issue. */
const previewIssueKey = () => new URLSearchParams(window.location.search).get('key') ?? 'DC-101';
let previewFaultApplied = false;
function previewIssueState(): FacilityState {
  if (!previewFaultApplied && new URLSearchParams(window.location.search).get('fault') === 'crac-02') {
    localState = applyComponentScenario(localState, 'CRAC-02', 'offline');
  }
  previewFaultApplied = true;
  return localState;
}

export function fetchIssueImpact(): Promise<IssueImpact> {
  return call('getIssueImpact', {}, () =>
    computeIssueImpact(previewIssueState(), { key: previewIssueKey() })
  );
}

/** Makes the issue being viewed the maintenance hold for its component. */
export function placeHoldFromIssue(componentId: string): Promise<IssueImpact> {
  return call('placeHoldFromIssue', { componentId }, () => {
    const key = previewIssueKey();
    localState = placeHold(previewIssueState(), {
      id: `hold-${Date.now()}`,
      issueKey: key,
      issueUrl: '',
      componentId,
      reason: `Work on ${componentId} is tracked in ${key}.`,
      createdAt: new Date().toISOString(),
      isLive: false,
    }).state;
    return computeIssueImpact(localState, { key });
  });
}

export function releaseHoldFromIssue(): Promise<IssueImpact> {
  return call('releaseHoldFromIssue', {}, () => {
    localState = releaseHold(previewIssueState(), previewIssueKey()).state;
    return computeIssueImpact(localState, { key: previewIssueKey() });
  });
}

export interface PipelineGateStatus {
  enabled: boolean;
  createdAt: string | null;
  url: string | null;
  /** Whether the signed-in user is a Jira administrator and may issue or revoke the token. */
  canManage?: boolean;
  /** Present only in the reply to enablePipelineGate. It cannot be read back later. */
  token?: string;
}

const PREVIEW_GATE: PipelineGateStatus = { enabled: false, createdAt: null, url: null };

export const getPipelineGate = (): Promise<PipelineGateStatus> =>
  call('getPipelineGate', {}, () => PREVIEW_GATE);
export const enablePipelineGate = (): Promise<PipelineGateStatus> =>
  call('enablePipelineGate', {}, () => PREVIEW_GATE);
export const disablePipelineGate = (): Promise<PipelineGateStatus> =>
  call('disablePipelineGate', {}, () => PREVIEW_GATE);
