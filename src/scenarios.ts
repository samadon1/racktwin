import { applyComponentScenario, racksDependingOn } from './simulation';
import { createInitialFacilityState, defaultMaintenanceWindows } from './topology';
import type {
  ActiveMaintenanceHold,
  ComponentStatus,
  FacilityState,
  LinkedJiraIssue,
} from './types';

/**
 * Pure state transitions shared by the Forge resolver, the Rovo/MCP actions and the local
 * preview, so all three behave identically.
 */

export interface PresetResult {
  state: FacilityState;
  triggerId: string | null;
  triggerStatus: ComponentStatus | 'nominal';
}

export const PRESETS: Record<
  string,
  { label: string; steps: Array<[componentId: string, status: ComponentStatus]> }
> = {
  nominal: { label: 'Nominal', steps: [] },
  'crac-02-offline': { label: 'CRAC-02 offline', steps: [['CRAC-02', 'offline']] },
  'pdu-b-fault': { label: 'PDU-B fault', steps: [['PDU-B', 'offline']] },
  'rack-b4-spike': { label: 'RACK-B4 +14 kW', steps: [['RACK-B4', 'thermal_spike']] },
  'cascading-compound': {
    label: 'CRAC-02 offline + RACK-B4 spike',
    steps: [
      ['CRAC-02', 'offline'],
      ['RACK-B4', 'thermal_spike'],
    ],
  },
};

/** Clears every fault, keeping seeded Jira/Confluence links, advisories and active holds. */
export function clearFaults(current: FacilityState): FacilityState {
  const fresh = createInitialFacilityState();
  return {
    ...current,
    coolingUnits: fresh.coolingUnits,
    powerBuses: fresh.powerBuses,
    racks: fresh.racks,
  };
}

export function applyPreset(current: FacilityState, presetId: string): PresetResult {
  const preset = PRESETS[presetId] ?? PRESETS.nominal;
  let state = clearFaults(current);
  for (const [componentId, status] of preset.steps) {
    state = applyComponentScenario(state, componentId, status);
  }
  const first = preset.steps[0];
  return {
    state,
    triggerId: first ? first[0] : null,
    triggerStatus: first ? first[1] : 'nominal',
  };
}

export function holdIssueSummary(componentId: string): string {
  return `[MAINTENANCE HOLD] ${componentId.toUpperCase()}: deployment gate locked`;
}

/** Records a hold and the Jira issue that represents it. */
export function placeHold(
  state: FacilityState,
  hold: Omit<ActiveMaintenanceHold, 'coveredRackIds'>
): { state: FacilityState; hold: ActiveMaintenanceHold } {
  const full: ActiveMaintenanceHold = {
    ...hold,
    componentId: hold.componentId.toUpperCase(),
    coveredRackIds: racksDependingOn(state, hold.componentId),
  };
  const issue: LinkedJiraIssue = {
    key: full.issueKey,
    summary: `${holdIssueSummary(full.componentId)}. ${full.reason}`,
    status: 'Hold active',
    priority: 'Highest',
    issueType: 'hold',
    componentIds: [full.componentId, ...full.coveredRackIds],
    url: full.issueUrl,
    isLive: full.isLive,
  };
  // One issue is one hold. Replacing a hold through its own issue key would silently lift the
  // lock on the first component, so it is refused.
  if (state.activeHolds.some((h) => h.issueKey === full.issueKey)) {
    throw new Error(`${full.issueKey} is already an active hold on another component.`);
  }
  // A hold can be placed on an issue RackTwin already tracks (the maintenance issue itself).
  // That issue keeps its own entry; only a new hold issue is added to the list.
  const tracked = state.jiraIssues.some((i) => i.key === full.issueKey && i.issueType !== 'hold');
  return {
    hold: full,
    state: {
      ...state,
      activeHolds: [full, ...state.activeHolds.filter((h) => h.issueKey !== full.issueKey)],
      jiraIssues: tracked
        ? state.jiraIssues
        : [issue, ...state.jiraIssues.filter((i) => i.key !== full.issueKey)],
    },
  };
}

/** Removes a hold. Returns the released hold, or null if no hold has that issue key. */
export function releaseHold(
  state: FacilityState,
  issueKey: string
): { state: FacilityState; released: ActiveMaintenanceHold | null } {
  const key = issueKey.trim().toUpperCase();
  const released = state.activeHolds.find((h) => h.issueKey.toUpperCase() === key) ?? null;
  if (!released) return { state, released: null };
  return {
    released,
    state: {
      ...state,
      activeHolds: state.activeHolds.filter((h) => h !== released),
      jiraIssues: state.jiraIssues.map((i) =>
        i.key === released.issueKey && i.issueType === 'hold' ? { ...i, status: 'Hold released' } : i
      ),
    },
  };
}

/** Full demo reset: nominal hall, no holds, seeded links kept. */
export function resetFacility(current: FacilityState): FacilityState {
  const cleared = clearFaults(current);
  return {
    ...cleared,
    activeHolds: [],
    jiraIssues: cleared.jiraIssues.filter((i) => i.issueType !== 'hold'),
    // The demo's planned outage is rescheduled ahead of now, keeping its link to the live issue.
    maintenanceWindows: defaultMaintenanceWindows().map((w) => ({
      ...w,
      issueKey: current.maintenanceWindows?.find((old) => old.id === w.id)?.issueKey ?? w.issueKey,
    })),
  };
}
