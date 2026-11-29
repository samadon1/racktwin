import { webTrigger } from '@forge/api';
import Resolver from '@forge/resolver';
import {
  commentOnIssue,
  isJiraAdmin,
  probeTeamworkGraph,
  userCan,
  readIssueBrief,
  seedLiveAtlassianDataCenter,
} from './atlassian';
import { canOperateHall, createHold, releaseHoldChecked } from './holds';
import { computeIssueImpact } from './issueImpact';
import { verifyDeploymentWindow } from './actions';
import { issuePipelineToken, revokePipelineToken } from './pipelineGate';
import { applyPreset, placeHold, resetFacility } from './scenarios';
import {
  applyComponentScenario,
  computeBlastRadius,
  evaluateDeploymentWindow,
  findComponentKind,
} from './simulation';
import {
  deleteAllHolds,
  loadFacilityState,
  loadPipelineGate,
  saveFacilityState,
  saveFacilityStateBestEffort,
  saveHold,
} from './storage';
import { syncAndSave } from './twgConnector';
import type { ComponentStatus, FacilityState } from './types';

/**
 * Resolver for the Custom UI (Jira project page, Jira issue panel and Confluence macro).
 *
 * Reading is open to anyone who can see the page. Anything that changes what the deploy gate
 * answers is checked against the caller's own Jira permissions, because the same resolver is
 * reachable from every issue view:
 *   - fault injection, presets, reset, seeding: admin of the project the hall was seeded in
 *     (a Jira admin until then). The project being viewed never counts.
 *   - releasing a hold: edit rights on the hold issue
 *   - the pipeline token: Jira admin
 * Placing a hold only ever closes the gate, so it needs no more than the right to see the page.
 */
const resolver = new Resolver();

type UiContext = {
  siteUrl?: string;
  moduleKey?: string;
  extension?: { project?: { key?: string }; issue?: { key?: string } };
};

const projectKeyOf = (context: unknown) => (context as UiContext)?.extension?.project?.key;
const issueKeyOf = (context: unknown) => (context as UiContext)?.extension?.issue?.key ?? '';
const siteUrlOf = (context: unknown) => (context as UiContext)?.siteUrl;

const STATUSES: ComponentStatus[] = ['nominal', 'offline', 'degraded', 'thermal_spike'];

async function requireOperator(_context: unknown, state: FacilityState): Promise<void> {
  if (!(await canOperateHall(state))) {
    throw new Error(
      state.projectKey
        ? `Changing the hall needs project admin rights in ${state.projectKey}.`
        : 'Until the hall is seeded, changing it needs Jira admin rights.'
    );
  }
}

resolver.define('getDashboardState', async ({ context }) => {
  const state = await loadFacilityState();
  return {
    state,
    blast: computeBlastRadius(state),
    twg: await probeTeamworkGraph(),
    contextProjectKey: projectKeyOf(context) ?? state.projectKey ?? null,
    moduleKey: (context as UiContext)?.moduleKey ?? 'racktwin-command-center',
    canOperate: await canOperateHall(state),
  };
});

resolver.define('toggleComponentState', async ({ payload, context }) => {
  const { componentId, status } = payload as { componentId: string; status: ComponentStatus };
  const current = await loadFacilityState();
  await requireOperator(context, current);
  if (!findComponentKind(current, String(componentId)) || !STATUSES.includes(status)) {
    throw new Error('Unknown component or status.');
  }
  const next = applyComponentScenario(await loadFacilityState(), componentId, status);
  await saveFacilityState(next);
  return { state: next, blast: computeBlastRadius(next, componentId, status) };
});

resolver.define('applyPresetScenario', async ({ payload, context }) => {
  const { presetId } = payload as { presetId: string };
  await requireOperator(context, await loadFacilityState());
  const { state, triggerId, triggerStatus } = applyPreset(await loadFacilityState(), presetId);
  await saveFacilityState(state);
  return { state, blast: computeBlastRadius(state, triggerId, triggerStatus) };
});

resolver.define('resetFacility', async ({ context }) => {
  await requireOperator(context, await loadFacilityState());
  const next = resetFacility(await loadFacilityState());
  await deleteAllHolds();
  await saveFacilityState(next);
  return { state: next, blast: computeBlastRadius(next) };
});

resolver.define('seedDemoDataCenter', async ({ context }) => {
  const before = await loadFacilityState();
  await requireOperator(context, before);
  const seeded = await seedLiveAtlassianDataCenter(before, {
    projectKey: projectKeyOf(context),
    siteUrl: siteUrlOf(context),
  });

  // Seeding takes several seconds of Jira and Confluence calls. Copy only what it owns onto a
  // state loaded afterwards, so a hold or fault changed in the meantime survives.
  const fresh = await loadFacilityState();
  const s = seeded.state;
  const keptHolds = fresh.jiraIssues.filter((i) => i.issueType === 'hold');
  await saveFacilityState({
    ...fresh,
    seeded: s.seeded,
    seededAt: s.seededAt,
    // The hall only takes on a project once something was really created there.
    projectKey:
      seeded.createdJiraCount + seeded.createdConfluenceCount > 0 ? s.projectKey : fresh.projectKey,
    siteUrl: s.siteUrl,
    // Holds and live issues already tracked are kept; only the sample issues are replaced.
    jiraIssues:
      seeded.createdJiraCount > 0
        ? [
            ...keptHolds,
            ...fresh.jiraIssues.filter((i) => i.issueType !== 'hold' && i.isLive),
            ...s.jiraIssues.filter((i) => i.issueType !== 'hold' && i.isLive),
          ]
        : fresh.jiraIssues,
    confluenceRunbooks:
      seeded.createdConfluenceCount > 0 ? s.confluenceRunbooks : fresh.confluenceRunbooks,
    // Point each planned outage at the live issue that schedules it.
    maintenanceWindows: (fresh.maintenanceWindows ?? []).map((w) => ({
      ...w,
      // Once the site has live issues, a window cites one of them or none: never a sample key
      // that could happen to match an unrelated real issue.
      issueKey:
        s.jiraIssues.find(
          (i) => i.isLive && i.issueType === 'maintenance' && i.componentIds[0] === w.componentId
        )?.key ?? (seeded.createdJiraCount > 0 ? undefined : w.issueKey),
    })),
  });

  const { state, twgSync } = await syncAndSave();
  return {
    state,
    blast: computeBlastRadius(state),
    createdJiraCount: seeded.createdJiraCount,
    createdConfluenceCount: seeded.createdConfluenceCount,
    twgSync,
    notes: seeded.notes,
  };
});

resolver.define('createMaintenanceHold', async ({ payload, context }) => {
  const { componentId, reason } = payload as { componentId: string; reason: string };
  const res = await createHold({
    componentId,
    reason,
    projectKey: projectKeyOf(context),
    siteUrl: siteUrlOf(context),
  });
  if (res.outcome === 'unknown_component') throw new Error(`Unknown component "${componentId}".`);
  return {
    state: res.state,
    blast: computeBlastRadius(res.state),
    hold: res.hold,
    jiraError: res.outcome === 'created' ? res.jiraError : null,
    alreadyHeld: res.outcome === 'already_held',
  };
});

resolver.define('releaseMaintenanceHold', async ({ payload }) => {
  const { issueKey } = payload as { issueKey: string };
  const res = await releaseHoldChecked({
    issueKey,
    comment: (h) =>
      `Maintenance hold released from the RackTwin Command Center. The deployment gate for ${h.coveredRackIds.join(', ')} is open again.`,
  });
  if (res.outcome === 'forbidden') throw new Error(res.message);
  return {
    state: res.state,
    blast: computeBlastRadius(res.state),
    released: res.outcome === 'released' ? res.hold : null,
  };
});

/** Reads what the issue being viewed means for the hall. */
async function issueImpactFor(state: FacilityState, issueKey: string) {
  const tracked = state.jiraIssues.some((i) => i.key === issueKey && i.issueType !== 'hold');
  // Issues RackTwin created are already known. Anything else is read so its text can be matched.
  const brief = tracked || !issueKey ? null : await readIssueBrief(issueKey);
  return computeIssueImpact(state, { key: issueKey, ...(brief ?? {}) });
}

/** The Jira issue panel: what this one issue means for the hall. */
resolver.define('getIssueImpact', async ({ context }) =>
  issueImpactFor(await loadFacilityState(), issueKeyOf(context))
);

/** Turns the issue being viewed into the maintenance hold, so no second issue is needed. */
resolver.define('placeHoldFromIssue', async ({ payload, context }) => {
  const issueKey = issueKeyOf(context);
  const componentId = String((payload as { componentId?: string }).componentId ?? '').toUpperCase();
  const before = await loadFacilityState();
  const impact = await issueImpactFor(before, issueKey);
  if (!issueKey || !findComponentKind(before, componentId) || !impact.componentIds.includes(componentId)) {
    throw new Error('This issue does not name that component.');
  }
  // The same right that releases a hold places one from an issue. Without it, anyone who can
  // merely view an issue could lock the hall and leave nobody able to unlock it.
  if (!(await userCan('EDIT_ISSUES', { issueKey })) && !(await isJiraAdmin())) {
    throw new Error('Placing a hold from this issue needs edit rights on it.');
  }

  const base = (siteUrlOf(context) || before.siteUrl || '').replace(/\/$/, '');
  const issueUrl = base ? `${base}/browse/${issueKey}` : '';
  const brief = before.jiraIssues.some((i) => i.key === issueKey)
    ? null
    : await readIssueBrief(issueKey);

  // All slow calls are done. Check and change one freshly loaded state.
  let current = await loadFacilityState();
  if (current.activeHolds.some((h) => h.issueKey === issueKey)) {
    throw new Error(`${issueKey} is already an active hold.`);
  }
  const existing = current.activeHolds.find((h) => h.componentId === componentId);
  if (existing) throw new Error(`${componentId} is already held by ${existing.issueKey}.`);

  // An issue RackTwin did not create is first tracked under its real title, so it keeps that
  // title in every list and goes back to being ordinary maintenance work once the hold is released.
  if (!current.jiraIssues.some((i) => i.key === issueKey)) {
    current = {
      ...current,
      jiraIssues: [
        {
          key: issueKey,
          summary: brief?.summary || `Work on ${componentId}`,
          status: 'Open',
          priority: 'Medium',
          issueType: 'maintenance',
          componentIds: impact.componentIds,
          url: issueUrl,
          isLive: true,
        },
        ...current.jiraIssues,
      ],
    };
  }
  const { state, hold } = placeHold(current, {
    id: `hold-${Date.now()}`,
    issueKey,
    issueUrl,
    componentId,
    reason: `Work on ${componentId} is tracked in ${issueKey}.`,
    createdAt: new Date().toISOString(),
    isLive: true,
  });
  await saveHold(hold);
  await saveFacilityStateBestEffort(state);
  await commentOnIssue(
    issueKey,
    `RackTwin maintenance hold placed on ${componentId}. Deployments to ${hold.coveredRackIds.join(', ')} are blocked at the gate until the hold is released from this issue or the RackTwin Command Center.`
  );
  return computeIssueImpact(state, { key: issueKey });
});

resolver.define('releaseHoldFromIssue', async ({ context }) => {
  const issueKey = issueKeyOf(context);
  const res = await releaseHoldChecked({
    issueKey,
    comment: (h) =>
      `RackTwin maintenance hold released. The deployment gate for ${h.coveredRackIds.join(', ')} is open again, subject to live thermal and power checks.`,
  });
  if (res.outcome === 'forbidden') throw new Error(res.message);
  return issueImpactFor(res.state, issueKey);
});

resolver.define('syncTwgAdvisories', async ({ context }) => {
  await requireOperator(context, await loadFacilityState());
  const { state, twgSync } = await syncAndSave();
  return { state, blast: computeBlastRadius(state), twgSync, twg: await probeTeamworkGraph() };
});

/** The gate console in the UI. It calls the tool itself, so it applies the same input rules. */
resolver.define('evaluateMcpGate', async ({ payload }) =>
  verifyDeploymentWindow(payload as Parameters<typeof verifyDeploymentWindow>[0])
);

const PIPELINE_GATE_MODULE = 'racktwin-pipeline-gate';

/** The pipeline token opens a public endpoint, so only a Jira administrator may issue it. */
async function requireAdmin(): Promise<void> {
  if (!(await isJiraAdmin())) {
    throw new Error('Only a Jira administrator can create or revoke the pipeline token.');
  }
}

/** Pipeline gate status. Never returns the token: only whether one exists and where to call. */
resolver.define('getPipelineGate', async () => {
  const record = await loadPipelineGate();
  return {
    enabled: record !== null,
    createdAt: record?.createdAt ?? null,
    url: record ? await webTrigger.getUrl(PIPELINE_GATE_MODULE) : null,
    canManage: await isJiraAdmin(),
  };
});

/** Issues a new pipeline token (replacing the old one) and returns it this one time. */
resolver.define('enablePipelineGate', async () => {
  await requireAdmin();
  const { token, createdAt } = await issuePipelineToken();
  return {
    enabled: true,
    createdAt,
    token,
    url: await webTrigger.getUrl(PIPELINE_GATE_MODULE),
    canManage: true,
  };
});

resolver.define('disablePipelineGate', async () => {
  await requireAdmin();
  await revokePipelineToken();
  return { enabled: false, createdAt: null, url: null, canManage: true };
});

export const handler = resolver.getDefinitions();
