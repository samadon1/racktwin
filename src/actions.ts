import { probeTeamworkGraph } from './atlassian';
import { createHold, releaseHoldChecked } from './holds';
import {
  applyComponentScenario,
  computeBlastRadius,
  evaluateDeploymentWindow,
  findComponentKind,
  refusedDeploymentCheck,
} from './simulation';
import { loadFacilityState } from './storage';
import type { ComponentStatus, FacilityState } from './types';

/**
 * Forge actions. The Rovo agent (`rovo:agent`) and the MCP server (`rovo:mcp`) both call these
 * exact functions, so a person in Rovo Chat and a coding agent over MCP get the same answer.
 *
 * Forge passes the declared inputs as top-level fields of the payload, plus a `context` object.
 */
interface ActionContext {
  context?: { jira?: { projectKey?: string } };
}

/**
 * A power draw from an agent or a pipeline: a number, or a numeric string. Anything else (null,
 * an empty string, a boolean) is not a number and must not quietly become 0 kW.
 */
export function parsePowerKw(raw: unknown): number | null {
  const n =
    typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The longest runtime the gate will answer for. Beyond this it refuses, it does not truncate. */
export const MAX_RUNTIME_HOURS = 720;

function normalizeScenario(raw?: string): ComponentStatus {
  const val = (raw ?? 'offline').trim().toLowerCase();
  return val === 'degraded' || val === 'thermal_spike' ? val : 'offline';
}

function componentIds(state: FacilityState): string[] {
  return [
    ...state.coolingUnits.map((c) => c.id),
    ...state.powerBuses.map((p) => p.id),
    ...state.racks.map((r) => r.id),
  ];
}

function unknownComponent(state: FacilityState, componentId: string) {
  return {
    error: `Unknown component "${componentId}".`,
    validComponentIds: componentIds(state),
  };
}

/** `check-rack-blast-radius`: a what-if. Never changes facility state. */
export async function checkRackBlastRadius(
  payload: { componentId?: string; scenario?: string } & ActionContext
) {
  const state = await loadFacilityState();
  const componentId = (payload?.componentId ?? '').trim().toUpperCase();
  if (!findComponentKind(state, componentId)) return unknownComponent(state, componentId);

  const scenario = normalizeScenario(payload?.scenario);
  const simulated = applyComponentScenario(state, componentId, scenario);
  const blast = computeBlastRadius(simulated, componentId, scenario);

  return {
    facility: `${state.facilityName} (${state.facilityId})`,
    whatIf: `${componentId} ${scenario}`,
    verdict: blast.verdict,
    shipConfidenceScore: blast.shipConfidenceScore,
    scoreBreakdown: blast.scoreBreakdown,
    headline: blast.headline,
    metrics: blast.metrics,
    zoneThermal: blast.zoneThermal,
    busLoads: blast.busLoads,
    blockers: blast.blockers,
    recommendedActions: blast.recommendedActions,
    affectedRacks: blast.rackImpacts
      .filter((r) => r.severity !== 'none')
      .map((r) => ({
        rackId: r.rackId,
        zone: r.zone,
        workload: r.workload,
        severity: r.severity,
        projectedInletTempC: r.projectedInletTempC,
        deltaTempC: r.deltaTempC,
        thermalState: r.thermalState,
        throttleEtaMinutes: r.throttleEtaMinutes,
        tripEtaMinutes: r.tripEtaMinutes,
        powerRedundancy: r.powerRedundancy,
        reasons: r.reasons,
      })),
    impactedJiraIssues: blast.impactedJiraIssues.map((i) => ({
      key: i.key,
      summary: i.summary,
      issueType: i.issueType,
      status: i.status,
      url: i.url,
    })),
    confluenceRunbooks: blast.relevantRunbooks.map((rb) => ({
      title: rb.title,
      oemVendor: rb.oemVendor,
      excerpt: rb.excerpt,
      url: rb.url,
    })),
    dcimAdvisories: blast.relevantAdvisories.map((a) => ({
      externalId: a.externalId,
      title: a.title,
      severity: a.severity,
      summary: a.summary,
      inTeamworkGraph: a.syncedToTwg,
    })),
  };
}

/** `verify-deployment-window`: the gate. Fails closed on anything it cannot verify. */
export async function verifyDeploymentWindow(
  payload: {
    targetRackOrZone?: string;
    workloadName?: string;
    additionalPowerKw?: number | string;
    expectedRuntimeHours?: number | string;
  } & ActionContext
) {
  const target = payload?.targetRackOrZone ?? '';
  const workload = (payload?.workloadName ?? '').trim() || 'unnamed workload';
  // Left out (or null, which agents send for "not set") means the default. A value that is
  // there but is not a number is refused: guessing 12 kW for "200 kW" could approve it.
  const given = (v: unknown) => v !== undefined && v !== null && v !== '';
  const kw = given(payload?.additionalPowerKw) ? parsePowerKw(payload?.additionalPowerKw) : 12;
  if (kw === null) {
    return refusedDeploymentCheck(target, workload, 'additionalPowerKw must be a plain number of kW, zero or more, for example 12.');
  }
  const runtime = given(payload?.expectedRuntimeHours)
    ? parsePowerKw(payload?.expectedRuntimeHours)
    : 0;
  if (runtime === null || runtime > MAX_RUNTIME_HOURS) {
    return refusedDeploymentCheck(target, workload, `expectedRuntimeHours must be a plain number of hours from 0 to ${MAX_RUNTIME_HOURS} (30 days), for example 8.`);
  }
  return evaluateDeploymentWindow(await loadFacilityState(), target, workload, kw, {
    runtimeHours: runtime,
  });
}

/** `create-maintenance-hold`: Jira issue plus a locked gate for the dependent racks. */
export async function createMaintenanceHold(
  payload: { componentId?: string; reason?: string; projectKey?: string } & ActionContext
) {
  const componentId = (payload?.componentId ?? '').trim().toUpperCase();
  const res = await createHold({
    componentId,
    reason: payload?.reason,
    projectKey: payload?.projectKey || payload?.context?.jira?.projectKey,
  });
  if (res.outcome === 'unknown_component') return unknownComponent(res.state, componentId);
  if (res.outcome === 'already_held') {
    return {
      created: false,
      hold: res.hold,
      message: `${componentId} is already under maintenance hold ${res.hold.issueKey}. No new issue was created.`,
    };
  }
  const { hold, jiraError } = res;
  return {
    created: true,
    hold,
    jiraIssueCreated: hold.isLive,
    message: hold.isLive
      ? `Maintenance hold ${hold.issueKey} is active for ${componentId}. Deployments to ${hold.coveredRackIds.join(', ')} now return HOLD_DEPLOY.`
      : `The gate is locked for ${hold.coveredRackIds.join(', ')}, but the Jira issue could not be created (${jiraError}). The hold exists in RackTwin only.`,
  };
}

/** `release-maintenance-hold`: reopens the gate and leaves an audit comment on the issue. */
export async function releaseMaintenanceHold(payload: { issueKey?: string } & ActionContext) {
  const res = await releaseHoldChecked({
    issueKey: payload?.issueKey ?? '',
    comment: (h) =>
      `Maintenance hold released via RackTwin. The deployment gate for ${h.coveredRackIds.join(', ')} is open again, subject to live thermal and power checks.`,
  });
  if (res.outcome === 'not_found') {
    return {
      released: false,
      message: `No active maintenance hold matches "${payload?.issueKey ?? ''}".`,
      activeHolds: res.state.activeHolds.map((h) => ({
        issueKey: h.issueKey,
        componentId: h.componentId,
      })),
    };
  }
  if (res.outcome === 'forbidden') {
    return { released: false, issueKey: res.hold.issueKey, message: res.message };
  }
  const blast = computeBlastRadius(res.state);
  return {
    released: true,
    issueKey: res.hold.issueKey,
    componentId: res.hold.componentId,
    jiraCommentAdded: res.commented,
    verdictNow: blast.verdict,
    shipConfidenceScoreNow: blast.shipConfidenceScore,
    message: `Hold ${res.hold.issueKey} released. The hall verdict is now ${blast.verdict} at ${blast.shipConfidenceScore}.`,
  };
}

/** `get-facility-telemetry`: the current state of the hall, with the single-failure ranking. */
export async function getFacilityTelemetry(payload: { zone?: string } & ActionContext = {}) {
  const state = await loadFacilityState();
  const blast = computeBlastRadius(state);
  const twg = await probeTeamworkGraph();
  const zone = (payload?.zone ?? '').trim().toUpperCase();
  const racks = blast.rackImpacts.filter((r) => !zone || r.zone === zone);

  return {
    facilityId: state.facilityId,
    facilityName: state.facilityName,
    region: state.region,
    linkedToLiveJiraAndConfluence: state.seeded,
    verdict: blast.verdict,
    shipConfidenceScore: blast.shipConfidenceScore,
    scoreBreakdown: blast.scoreBreakdown,
    headline: blast.headline,
    metrics: blast.metrics,
    zoneThermal: blast.zoneThermal,
    busLoads: blast.busLoads,
    coolingUnits: state.coolingUnits.map((c) => ({
      id: c.id,
      model: c.model,
      status: c.status,
      ratedCapacityKw: c.ratedCapacityKw,
      zones: c.zones,
    })),
    racks: racks.map((r) => ({
      rackId: r.rackId,
      zone: r.zone,
      workload: r.workload,
      powerKw: r.effectivePowerKw,
      inletTempC: r.projectedInletTempC,
      throttleLimitC: r.maxSafeInletTempC,
      thermalState: r.thermalState,
      powerRedundancy: r.powerRedundancy,
      heldBy: r.heldBy,
    })),
    contingencies: blast.contingencies,
    blockers: blast.blockers,
    activeHolds: state.activeHolds,
    teamworkGraph: {
      ...twg,
      dcimAdvisoryCount: state.dcimAdvisories.length,
      advisoriesIngested: state.dcimAdvisories.filter((a) => a.syncedToTwg).length,
      lastSyncAt: state.lastTwgSyncAt ?? null,
    },
  };
}
