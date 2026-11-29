import {
  commentOnIssue,
  createLiveMaintenanceHold,
  isJiraAdmin,
  userCan,
  userHasConsented,
} from './atlassian';
import { placeHold, releaseHold } from './scenarios';
import { findComponentKind } from './simulation';
import {
  deleteHold,
  loadFacilityState,
  saveFacilityStateBestEffort,
  saveHold,
} from './storage';
import type { ActiveMaintenanceHold, FacilityState } from './types';

/**
 * Hold creation and release, shared by the UI resolver and the Rovo and MCP tools so every
 * caller gets the same checks.
 *
 * Both do slow Jira calls, so each flow does its network work first and applies its change to
 * a state loaded afterwards. Each hold is stored under its own key (see storage.ts), so placing
 * or releasing one is a single write that no other save can undo.
 */
const MAX_REASON = 500;

/**
 * Who may change the hall: an admin of the project the hall was seeded in. The project being
 * viewed is deliberately ignored, because the Command Center appears in every project and an
 * admin of some other project has no say over this hall. Before seeding there is no owning
 * project yet, so only a Jira administrator qualifies.
 */
export async function canOperateHall(state: FacilityState): Promise<boolean> {
  if (!state.projectKey) return isJiraAdmin();
  // The separate Jira admin check matters when the project itself is gone: the scoped check
  // then fails for everyone, and someone must still be able to reset the hall.
  return (
    (await userCan('ADMINISTER_PROJECTS', { projectKey: state.projectKey })) || (await isJiraAdmin())
  );
}

export type CreateHoldResult =
  | { outcome: 'unknown_component'; state: FacilityState }
  | { outcome: 'already_held'; state: FacilityState; hold: ActiveMaintenanceHold }
  | {
      outcome: 'created';
      state: FacilityState;
      hold: ActiveMaintenanceHold;
      jiraError: string | null;
    };

export async function createHold(params: {
  componentId: string;
  reason?: string;
  projectKey?: string;
  siteUrl?: string;
}): Promise<CreateHoldResult> {
  const componentId = (params.componentId ?? '').trim().toUpperCase();
  const before = await loadFacilityState();
  if (!findComponentKind(before, componentId)) return { outcome: 'unknown_component', state: before };
  const held = (s: FacilityState) => s.activeHolds.find((h) => h.componentId === componentId);
  const existing = held(before);
  if (existing) return { outcome: 'already_held', state: before, hold: existing };

  const reason = (
    params.reason?.trim() ||
    `Redundancy at risk on ${componentId}; holding workloads until it is verified nominal.`
  ).slice(0, MAX_REASON);
  const { hold: draft, jiraError } = await createLiveMaintenanceHold({
    state: before,
    componentId,
    reason,
    // Once the site is seeded, hold issues always go to that project. A caller cannot aim
    // them at a different one.
    projectKey: before.projectKey || params.projectKey,
    siteUrl: params.siteUrl,
  });

  // Someone else may have placed a hold on this component while Jira was being called.
  const fresh = await loadFacilityState();
  const raced = held(fresh);
  if (raced) return { outcome: 'already_held', state: fresh, hold: raced };
  const { state, hold } = placeHold(fresh, draft);
  await saveHold(hold);
  await saveFacilityStateBestEffort(state);
  return { outcome: 'created', state, hold, jiraError };
}

export type ReleaseHoldResult =
  | { outcome: 'not_found'; state: FacilityState }
  | { outcome: 'forbidden'; state: FacilityState; hold: ActiveMaintenanceHold; message: string }
  | { outcome: 'released'; state: FacilityState; hold: ActiveMaintenanceHold; commented: boolean };

/**
 * Releasing a hold reopens the gate, so the caller must be allowed to: edit rights on the hold
 * issue, or project admin rights for a hold that has no Jira issue behind it.
 */
export async function releaseHoldChecked(params: {
  issueKey: string;
  comment: (hold: ActiveMaintenanceHold) => string;
}): Promise<ReleaseHoldResult> {
  const before = await loadFacilityState();
  const found = releaseHold(before, params.issueKey ?? '').released;
  if (!found) return { outcome: 'not_found', state: before };

  // A Jira admin can always release, including a hold whose issue has since been deleted.
  const allowed = found.isLive
    ? (await userCan('EDIT_ISSUES', { issueKey: found.issueKey })) || (await isJiraAdmin())
    : await canOperateHall(before);
  if (!allowed) {
    const message = (await userHasConsented()) ? FORBIDDEN_RELEASE : NO_CONSENT_RELEASE;
    return { outcome: 'forbidden', state: before, hold: found, message };
  }

  const { state, released } = releaseHold(await loadFacilityState(), found.issueKey);
  if (!released) return { outcome: 'not_found', state };
  await deleteHold(released.issueKey);
  // The hold is gone from here on, so the caller must hear "released" whatever happens next.
  // This save only updates the hold issue's label in RackTwin's lists.
  await saveFacilityStateBestEffort(state);
  const commented = released.isLive
    ? await commentOnIssue(released.issueKey, params.comment(released))
    : false;
  return { outcome: 'released', state, hold: released, commented };
}

export const FORBIDDEN_RELEASE =
  'You are not allowed to release this hold. It needs edit rights on the hold issue, or project admin rights for a hold with no Jira issue.';

export const NO_CONSENT_RELEASE =
  'RackTwin could not check your permissions because you have not granted it access yet. Open RackTwin in Jira once and allow access, then try again. The hold stays in place.';
