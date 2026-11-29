import {
  applyComponentScenario,
  computeBlastRadius,
  evaluateDeploymentWindow,
  findComponentKind,
} from './simulation';
import type {
  ActiveMaintenanceHold,
  ComponentStatus,
  DeploymentVerdictType,
  FacilityState,
} from './types';

/**
 * What one Jira issue means for the hall. Shown on the issue itself, so the person about to
 * start a repair or approve a release sees the physical consequence where they are working.
 */
export interface IssueImpact {
  issueKey: string;
  /**
   * hold: this issue is an active maintenance hold.
   * release: this issue ships a workload; the answer is the deploy gate for its racks.
   * what-if: this issue is work on a component; the answer is the hall with it out of service.
   * none: no RackTwin component is named in the issue.
   */
  kind: 'hold' | 'release' | 'what-if' | 'none';
  headline: string;
  verdict: DeploymentVerdictType | null;
  score: number | null;
  /** Hall score right now, for comparison with a what-if. */
  currentScore: number;
  componentIds: string[];
  primaryComponentId: string | null;
  primaryComponentStatus: ComponentStatus | null;
  findings: string[];
  racks: Array<{
    rackId: string;
    inletTempC: number;
    throttleLimitC: number;
    throttleEtaMinutes: number | null;
    severity: 'none' | 'warning' | 'critical';
  }>;
  hold: ActiveMaintenanceHold | null;
  /** Issue key of a hold some other issue already has on the primary component. */
  heldBy: string | null;
}

export interface IssueRef {
  key: string;
  summary?: string;
  labels?: string[];
}

const RANK: Record<DeploymentVerdictType, number> = { SHIP: 0, CAUTION: 1, HOLD_DEPLOY: 2 };

/** Component ids named in free text, in the order they appear. */
export function componentsNamedIn(state: FacilityState, text: string): string[] {
  const known = new Set([
    ...state.coolingUnits.map((c) => c.id),
    ...state.powerBuses.map((p) => p.id),
    ...state.racks.map((r) => r.id),
  ]);
  const found: string[] = [];
  // "RACK-B4", "rack b4" and "RACKB4" all name the same rack.
  for (const match of text.toUpperCase().matchAll(/\b(CRAC|CDU|PDU|RACK)[- ]?([A-Z0-9]+)\b/g)) {
    const id = `${match[1]}-${match[2]}`;
    if (known.has(id) && !found.includes(id)) found.push(id);
  }
  // "Zone B" or "ZONE-B" names every rack in that zone. The capital letters are required so
  // ordinary prose ("the cold zone a week ago") does not match.
  for (const match of text.matchAll(/\b(?:Zone[- ]|ZONE[- ])([A-Z])\b/g)) {
    for (const rack of state.racks) {
      if (rack.zone === `ZONE-${match[1]}` && !found.includes(rack.id)) found.push(rack.id);
    }
  }
  return found;
}

function statusOf(state: FacilityState, id: string): ComponentStatus | null {
  return (
    [...state.coolingUnits, ...state.powerBuses, ...state.racks].find((c) => c.id === id)
      ?.status ?? null
  );
}

export function computeIssueImpact(state: FacilityState, issue: IssueRef): IssueImpact {
  const key = issue.key.toUpperCase();
  const current = computeBlastRadius(state);
  const known = state.jiraIssues.find((i) => i.key.toUpperCase() === key);
  const text = `${issue.summary ?? ''} ${known?.summary ?? ''}`;
  const componentIds = known?.componentIds.length
    ? known.componentIds
    : componentsNamedIn(state, text);

  const base = {
    issueKey: key,
    currentScore: current.shipConfidenceScore,
    componentIds,
    findings: [] as string[],
    racks: [] as IssueImpact['racks'],
    hold: null as ActiveMaintenanceHold | null,
    heldBy: null as string | null,
  };

  const hold = state.activeHolds.find((h) => h.issueKey.toUpperCase() === key);
  if (hold) {
    return {
      ...base,
      kind: 'hold',
      headline: `This hold is active. Deployments to ${hold.coveredRackIds.length} racks are blocked until it is released.`,
      verdict: 'HOLD_DEPLOY',
      score: current.shipConfidenceScore,
      componentIds: [hold.componentId, ...hold.coveredRackIds.filter((r) => r !== hold.componentId)],
      primaryComponentId: hold.componentId,
      primaryComponentStatus: statusOf(state, hold.componentId),
      findings: [hold.reason],
      racks: current.rackImpacts
        .filter((r) => hold.coveredRackIds.includes(r.rackId))
        .map(toRackRow),
      hold,
    };
  }

  if (componentIds.length === 0) {
    return {
      ...base,
      kind: 'none',
      headline: 'No RackTwin component is named in this issue.',
      verdict: null,
      score: null,
      primaryComponentId: null,
      primaryComponentStatus: null,
    };
  }

  const rackIds = componentIds.filter((id) => findComponentKind(state, id) === 'rack');
  // A linked issue knows its type. For any other issue a `release` label decides. Failing that,
  // an issue that names a cooling unit or a bus is work on that unit, whatever verbs it uses
  // ("do not deploy while CRAC-02 is repaired"), and only racks-only text reads as a release.
  const labelled = Boolean(issue.labels?.some((l) => l.toLowerCase() === 'release'));
  const isRelease = known
    ? known.issueType === 'release'
    : labelled ||
      (rackIds.length === componentIds.length &&
        /\b(release|rollout|deploy|deployment)\b/i.test(text));

  if (isRelease && rackIds.length > 0) {
    // One gate question for the whole release: its load lands on the hall at once, whether it
    // names one rack, several, or a whole zone.
    const checks = [evaluateDeploymentWindow(state, [...rackIds].sort().join(','), key, 12)];
    const worst = checks.reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a));
    const findings = [...new Set(checks.flatMap((c) => [...c.blockers, ...c.cautions]))];
    const seen = new Set<string>();
    const racks = checks
      .flatMap((c) => c.affectedRacks)
      .filter((r) => rackIds.includes(r.rackId) && !seen.has(r.rackId) && seen.add(r.rackId))
      .sort((x, y) => x.rackId.localeCompare(y.rackId))
      .map(toRackRow);
    return {
      ...base,
      kind: 'release',
      headline:
        worst.verdict === 'SHIP'
          ? `Clear to deploy to ${rackIds.length} racks right now.`
          : worst.verdict === 'CAUTION'
            ? `Deployable with caution: ${findings.length} thing(s) to review first.`
            : `Do not deploy this release now: ${worst.blockers.length || 1} blocker(s).`,
      verdict: worst.verdict,
      score: Math.min(...checks.map((c) => c.shipConfidenceScore)),
      primaryComponentId: rackIds[0],
      primaryComponentStatus: statusOf(state, rackIds[0]),
      findings,
      racks,
    };
  }

  // Work on a component. A linked issue lists its subject first. For free text, infrastructure
  // outranks racks: a cooling unit named next to the racks it serves is the thing being fixed.
  const primary = known
    ? componentIds[0]
    : (componentIds.find((id) => findComponentKind(state, id) !== 'rack') ?? componentIds[0]);
  const status = statusOf(state, primary);
  const alreadyOut = status !== null && status !== 'nominal';
  const isRack = findComponentKind(state, primary) === 'rack';
  const scenario: ComponentStatus = isRack ? 'thermal_spike' : 'offline';

  // The question is what this work adds, so it is asked of the hall without its holds (a hold
  // elsewhere must not turn every answer into HOLD) and compared with the hall as it is now.
  const noHolds = { ...state, activeHolds: [] };
  const baseline = computeBlastRadius(noHolds);
  const blast = alreadyOut
    ? computeBlastRadius(noHolds, primary, status)
    : computeBlastRadius(applyComponentScenario(noHolds, primary, scenario), primary, scenario);
  const SEVERITY = { none: 0, warning: 1, critical: 2 };
  const was = new Map(baseline.rackImpacts.map((r) => [r.rackId, r]));
  const hit = alreadyOut
    ? blast.rackImpacts.filter((r) => r.severity !== 'none')
    : blast.rackImpacts.filter((r) => {
        const b = was.get(r.rackId);
        return (
          SEVERITY[r.severity] > SEVERITY[b?.severity ?? 'none'] ||
          (r.severity !== 'none' && r.projectedInletTempC > (b?.projectedInletTempC ?? 0) + 0.05)
        );
      });
  // Harmless means nothing got worse: no rack, and no hall-level finding either (a zone left
  // 1 kW short of cooling shows up as a blocker before any rack crosses a limit).
  const harmless =
    !alreadyOut &&
    hit.length === 0 &&
    RANK[blast.verdict] <= RANK[baseline.verdict] &&
    blast.blockers.length <= baseline.blockers.length;
  const what = isRack ? `A thermal spike on ${primary}` : `Taking ${primary} out of service`;
  const stateWord =
    status === 'offline' ? 'out of service' : status === 'degraded' ? 'degraded' : 'running hot';

  return {
    ...base,
    kind: 'what-if',
    headline: alreadyOut
      ? `${primary} is ${stateWord} now. ${blast.headline}`
      : harmless
        ? `${what} now would not make any rack worse than it is.`
        : `${what} now would affect ${hit.length} rack(s). ${blast.headline}`,
    // "No added risk" is not the same as "clear to ship": the hall may be blocked for other
    // reasons, so a harmless what-if carries no verdict at all.
    verdict: harmless ? null : blast.verdict,
    score: harmless ? null : blast.shipConfidenceScore,
    primaryComponentId: primary,
    primaryComponentStatus: status,
    heldBy: state.activeHolds.find((h) => h.componentId === primary)?.issueKey ?? null,
    findings: harmless
      ? []
      : blast.blockers.length > 0
        ? blast.blockers
        : blast.recommendedActions.slice(0, 2),
    racks: hit.map(toRackRow),
  };
}

function toRackRow(r: {
  rackId: string;
  projectedInletTempC: number;
  maxSafeInletTempC: number;
  throttleEtaMinutes: number | null;
  severity: 'none' | 'warning' | 'critical';
}): IssueImpact['racks'][number] {
  return {
    rackId: r.rackId,
    inletTempC: r.projectedInletTempC,
    throttleLimitC: r.maxSafeInletTempC,
    throttleEtaMinutes: r.throttleEtaMinutes,
    severity: r.severity,
  };
}
