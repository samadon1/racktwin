import type {
  MaintenanceWindow,
  BlastRadiusResult,
  BusLoad,
  ComponentStatus,
  Contingency,
  DeploymentVerdictType,
  DeploymentWindowCheck,
  FacilityState,
  RackImpact,
  ScoreFactor,
  ShockwaveEdge,
  ZoneId,
  ZoneThermal,
} from './types';

/**
 * Every constant the model uses, in one place. The engine is a deliberately simple lumped model:
 * a steady-state heat balance per cooling zone, a first-order thermal response for timing, and a
 * load-flow check per power bus. It is deterministic: the same facility state always gives the
 * same answer, and every number in the result can be traced back to these values.
 */
export const MODEL = {
  /** Steady-state inlet rise per kW of rack heat that no cooling unit absorbs. */
  uncooledRiseCPerKw: 0.44,
  /** Inlet rise per kW of planned extra load that the zone can still cool (flow is rebalanced). */
  cooledRiseCPerKw: 0.08,
  /** Inlet rise per kW of an unplanned power spike (flow setpoints have not caught up). */
  spikeRiseCPerKw: 0.35,
  /** Size of the unplanned spike injected by the thermal_spike scenario. */
  spikeKw: 14,
  /** Inlet rise on a rack when one of its cooling loops is out and flow is rerouted. */
  lostLoopRiseC: 1.5,
  /** Inlet rise on a rack when one of its cooling loops is degraded. */
  degradedLoopRiseC: 0.8,
  /** Inlet rise on a rack whose own liquid manifold is degraded. */
  degradedRackRiseC: 3.0,
  /** Capacity left in a degraded cooling unit or power bus. */
  degradedCapacityFactor: 0.55,
  /** Time constant of the coolant loop's first-order response, in minutes. */
  thermalTauMinutes: 9,
  /** A rack this far above its baseline is reported as ELEVATED. */
  elevatedDeltaC: 2.0,
  /** Exhaust is modelled as inlet plus this rise, plus a small load-dependent term. */
  exhaustRiseC: 11.5,
  exhaustRiseCPerKw: 0.08,
  score: {
    base: 100,
    noSpareForSingleFailure: -6,
    coolingUnitOutOfService: -10,
    uncooledHeat: -12,
    powerRedundancyLost: -26,
    perThrottlingRack: -10,
    /** On top of the throttling deduction, for a rack that will pass its emergency trip limit. */
    perTrippingRack: -6,
    perOverloadedRack: -8,
    perWarningRack: -3,
    releaseTargetsCriticalRacks: -4,
    perActiveHold: -6,
    holdBelow: 60,
    cautionBelow: 85,
  },
} as const;

const ZONES: ZoneId[] = ['ZONE-A', 'ZONE-B'];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function capacityFactor(status: ComponentStatus): number {
  if (status === 'offline') return 0;
  if (status === 'nominal') return 1;
  return MODEL.degradedCapacityFactor;
}

export function cloneState(state: FacilityState): FacilityState {
  return JSON.parse(JSON.stringify(state)) as FacilityState;
}

export function findComponentKind(
  state: FacilityState,
  componentId: string
): 'cooling' | 'power' | 'rack' | null {
  const id = componentId.trim().toUpperCase();
  if (state.coolingUnits.some((c) => c.id === id)) return 'cooling';
  if (state.powerBuses.some((p) => p.id === id)) return 'power';
  if (state.racks.some((r) => r.id === id)) return 'rack';
  return null;
}

/** Returns a copy of the state with one component put into the given status. */
export function applyComponentScenario(
  baseState: FacilityState,
  componentId: string,
  scenario: ComponentStatus
): FacilityState {
  const next = cloneState(baseState);
  const id = componentId.trim().toUpperCase();
  const target =
    next.coolingUnits.find((c) => c.id === id) ??
    next.powerBuses.find((p) => p.id === id) ??
    next.racks.find((r) => r.id === id);
  if (!target) return next;

  // A power spike only means something on a rack. On plant equipment treat it as degraded.
  const isRack = next.racks.some((r) => r.id === id);
  target.status = !isRack && scenario === 'thermal_spike' ? 'degraded' : scenario;
  return next;
}

/** Racks that depend on a component: the racks a maintenance hold on it must protect. */
export function racksDependingOn(state: FacilityState, componentId: string): string[] {
  const id = componentId.trim().toUpperCase();
  const kind = findComponentKind(state, id);
  if (kind === 'cooling') {
    return state.racks.filter((r) => r.coolingUnits.includes(id)).map((r) => r.id);
  }
  if (kind === 'power') {
    return state.racks
      .filter((r) => r.primaryBus === id || r.secondaryBus === id)
      .map((r) => r.id);
  }
  if (kind === 'rack') return [id];
  return [];
}

/** Minutes for a first-order response starting at `start` and settling at `steady` to cross `limit`. */
function minutesToCross(start: number, steady: number, limit: number): number | null {
  if (start >= limit) return 0;
  if (steady <= limit) return null;
  const minutes = MODEL.thermalTauMinutes * Math.log((steady - start) / (steady - limit));
  return Math.max(1, Math.round(minutes));
}

/** Inlet temperature `minutes` after the event, for charting the thermal runway. */
export function inletAtMinute(impact: RackImpact, minutes: number): number {
  const delta = impact.projectedInletTempC - impact.baseInletTempC;
  return impact.baseInletTempC + delta * (1 - Math.exp(-minutes / impact.thermalTauMinutes));
}

interface ComputeOptions {
  /** Also simulate every single-component failure from this state. Off for nested runs. */
  contingencies?: boolean;
}

export function computeBlastRadius(
  state: FacilityState,
  triggerComponentId: string | null = null,
  triggerScenario: ComponentStatus | 'nominal' = 'nominal',
  options: ComputeOptions = {}
): BlastRadiusResult {
  const withContingencies = options.contingencies ?? true;

  // ── 1. Power: which feeds are live, what each bus carries, what a rack is left with ──────────
  const busById = new Map(state.powerBuses.map((b) => [b.id, b]));
  const busContinuousLimit = new Map(
    state.powerBuses.map((b) => [
      b.id,
      b.ratedCapacityKw * b.continuousLoadFactor * capacityFactor(b.status),
    ])
  );
  const liveFeeds = new Map<string, string[]>();
  const rackPower = new Map<string, number>();
  let totalHallLoadKw = 0;

  for (const rack of state.racks) {
    const feeds = [rack.primaryBus, rack.secondaryBus].filter((id) => {
      const bus = busById.get(id);
      return bus !== undefined && bus.status !== 'offline';
    });
    liveFeeds.set(rack.id, feeds);

    let power = 0;
    if (rack.status !== 'offline' && feeds.length > 0) {
      power =
        rack.basePowerKw +
        rack.extraPowerKw +
        (rack.status === 'thermal_spike' ? MODEL.spikeKw : 0);
    }
    rackPower.set(rack.id, power);
    totalHallLoadKw += power;
  }

  const busLoadKw = new Map(state.powerBuses.map((b) => [b.id, 0]));
  for (const rack of state.racks) {
    const feeds = liveFeeds.get(rack.id) ?? [];
    for (const id of feeds) {
      busLoadKw.set(id, (busLoadKw.get(id) ?? 0) + (rackPower.get(rack.id) ?? 0) / feeds.length);
    }
  }

  const busLoads: BusLoad[] = state.powerBuses.map((b) => {
    const limit = busContinuousLimit.get(b.id) ?? 0;
    const load = busLoadKw.get(b.id) ?? 0;
    return {
      busId: b.id,
      status: b.status,
      loadKw: round1(load),
      continuousLimitKw: round1(limit),
      loadPct: limit > 0 ? round1((load / limit) * 100) : 0,
    };
  });

  // If one more bus dropped, the weakest survivor would have to carry the whole hall.
  const liveBuses = state.powerBuses.filter((b) => b.status !== 'offline');
  const weakestLiveLimit =
    liveBuses.length > 0
      ? Math.min(...liveBuses.map((b) => busContinuousLimit.get(b.id) ?? 0))
      : 0;
  const singleBusFailoverLoadPct =
    weakestLiveLimit > 0 ? round1((totalHallLoadKw / weakestLiveLimit) * 100) : 999;
  const failoverSpareKw = round1(weakestLiveLimit - totalHallLoadKw);
  const allBusesNominal = state.powerBuses.every((b) => b.status === 'nominal');
  const powerRedundancyIntact =
    allBusesNominal && state.powerBuses.length >= 2 && singleBusFailoverLoadPct <= 100;
  const activePowerCapacityKw = state.powerBuses.reduce(
    (sum, b) => sum + (busContinuousLimit.get(b.id) ?? 0),
    0
  );

  // ── 2. Cooling: allocate each unit's capacity to the zones it can reach ──────────────────────
  const heatLoad: Record<ZoneId, number> = { 'ZONE-A': 0, 'ZONE-B': 0 };
  for (const rack of state.racks) heatLoad[rack.zone] += rackPower.get(rack.id) ?? 0;

  const remaining: Record<ZoneId, number> = { ...heatLoad };
  const supplied: Record<ZoneId, number> = { 'ZONE-A': 0, 'ZONE-B': 0 };
  const unitSpare = new Map(
    state.coolingUnits.map((u) => [u.id, u.ratedCapacityKw * capacityFactor(u.status)])
  );
  const crossTieUsed = new Map(state.coolingUnits.map((u) => [u.id, 0]));
  const activeCoolingCapacityKw = [...unitSpare.values()].reduce((a, b) => a + b, 0);

  const give = (unitId: string, zone: ZoneId, limit: number) => {
    const amount = Math.max(0, Math.min(unitSpare.get(unitId) ?? 0, remaining[zone], limit));
    unitSpare.set(unitId, (unitSpare.get(unitId) ?? 0) - amount);
    remaining[zone] -= amount;
    supplied[zone] += amount;
    return amount;
  };

  // Dedicated units first, then shared units to their primary zone, then cross-tie spill-over.
  const dedicated = state.coolingUnits.filter((u) => u.zones.length === 1);
  const shared = state.coolingUnits.filter((u) => u.zones.length > 1);
  for (const u of dedicated) give(u.id, u.primaryZone, Infinity);
  for (const u of shared) give(u.id, u.primaryZone, Infinity);
  for (const u of shared) {
    for (const zone of u.zones) {
      if (zone === u.primaryZone) continue;
      const used = give(u.id, zone, u.crossTieLimitKw - (crossTieUsed.get(u.id) ?? 0));
      crossTieUsed.set(u.id, (crossTieUsed.get(u.id) ?? 0) + used);
    }
  }

  const zoneThermal: ZoneThermal[] = ZONES.map((zone) => {
    let spare = 0;
    for (const u of state.coolingUnits) {
      if (!u.zones.includes(zone)) continue;
      const left = unitSpare.get(u.id) ?? 0;
      spare +=
        zone === u.primaryZone
          ? left
          : Math.min(left, u.crossTieLimitKw - (crossTieUsed.get(u.id) ?? 0));
    }
    return {
      zone,
      heatLoadKw: round1(heatLoad[zone]),
      suppliedKw: round1(supplied[zone]),
      spareKw: round1(Math.max(0, spare)),
      deficitKw: round1(Math.max(0, remaining[zone])),
    };
  });
  const deficit: Record<ZoneId, number> = {
    'ZONE-A': Math.max(0, remaining['ZONE-A']),
    'ZONE-B': Math.max(0, remaining['ZONE-B']),
  };
  const uncooledHeatKw = round1(deficit['ZONE-A'] + deficit['ZONE-B']);
  const coolingUnitsOut = state.coolingUnits.filter((c) => c.status !== 'nominal');
  const coolingRedundancyIntact = coolingUnitsOut.length === 0 && uncooledHeatKw === 0;

  // ── 3. Maintenance holds: which racks each one blocks ────────────────────────────────────────
  const heldBy = new Map<string, string>();
  for (const hold of state.activeHolds) {
    const covered = hold.coveredRackIds ?? racksDependingOn(state, hold.componentId);
    for (const rackId of covered) {
      if (!heldBy.has(rackId)) heldBy.set(rackId, hold.issueKey);
    }
  }

  // ── 4. Per-rack thermal and power impact ─────────────────────────────────────────────────────
  const rackImpacts: RackImpact[] = [];
  const shockwaveEdges: ShockwaveEdge[] = [];
  const impactedComponentIds = new Set<string>();
  if (triggerComponentId && triggerScenario !== 'nominal') {
    impactedComponentIds.add(triggerComponentId.toUpperCase());
  }
  for (const c of coolingUnitsOut) impactedComponentIds.add(c.id);
  for (const p of state.powerBuses) if (p.status !== 'nominal') impactedComponentIds.add(p.id);

  for (const rack of state.racks) {
    const power = rackPower.get(rack.id) ?? 0;
    const feeds = liveFeeds.get(rack.id) ?? [];
    const reasons: string[] = [];

    let powerRedundancy: RackImpact['powerRedundancy'] = 'A+B_DUAL';
    if (feeds.length === 0) {
      powerRedundancy = 'NO_POWER';
      reasons.push(`Both power feeds (${rack.primaryBus}, ${rack.secondaryBus}) are offline.`);
    } else if (feeds.length === 1) {
      const bus = busLoads.find((b) => b.busId === feeds[0])!;
      if (bus.loadKw > bus.continuousLimitKw) {
        powerRedundancy = 'OVERLOADED';
        reasons.push(
          `Single-corded on ${bus.busId}, which carries ${bus.loadKw} kW against a ${bus.continuousLimitKw} kW continuous limit (${bus.loadPct}%).`
        );
      } else {
        powerRedundancy = 'SINGLE_CORDED';
        reasons.push(
          `No power redundancy: single-corded on ${bus.busId} at ${bus.loadPct}% of its continuous limit.`
        );
      }
    }

    const boundUnits = state.coolingUnits.filter((c) => rack.coolingUnits.includes(c.id));
    const lostLoops = boundUnits.filter((c) => c.status === 'offline');
    const degradedLoops = boundUnits.filter(
      (c) => c.status !== 'offline' && c.status !== 'nominal'
    );

    const zoneLoad = heatLoad[rack.zone];
    const rackUncooledKw = zoneLoad > 0 ? deficit[rack.zone] * (power / zoneLoad) : 0;

    let deltaTempC = 0;
    if (power > 0) {
      deltaTempC += rackUncooledKw * MODEL.uncooledRiseCPerKw;
      deltaTempC += lostLoops.length * MODEL.lostLoopRiseC;
      deltaTempC += degradedLoops.length * MODEL.degradedLoopRiseC;
      deltaTempC += rack.extraPowerKw * MODEL.cooledRiseCPerKw;
      if (rack.status === 'thermal_spike') {
        deltaTempC += MODEL.spikeKw * MODEL.spikeRiseCPerKw;
        reasons.push(`Unplanned +${MODEL.spikeKw} kW power spike on this rack.`);
      } else if (rack.status === 'degraded') {
        deltaTempC += MODEL.degradedRackRiseC;
        reasons.push('Rack liquid manifold pressure is degraded.');
      }
    }
    if (rackUncooledKw > 0.05) {
      reasons.push(
        `${round1(rackUncooledKw)} kW of this rack's heat has no cooling path (${rack.zone} is short ${round1(deficit[rack.zone])} kW).`
      );
    }
    if (lostLoops.length > 0) {
      reasons.push(`Cooling loop ${lostLoops.map((u) => u.id).join(', ')} is offline.`);
    }
    if (degradedLoops.length > 0) {
      reasons.push(`Cooling loop ${degradedLoops.map((u) => u.id).join(', ')} is degraded.`);
    }

    deltaTempC = round1(deltaTempC);
    const projectedInletTempC = round1(rack.baseInletTempC + deltaTempC);
    const projectedExhaustTempC = round1(
      projectedInletTempC + MODEL.exhaustRiseC + power * MODEL.exhaustRiseCPerKw
    );
    const throttleEtaMinutes = minutesToCross(
      rack.baseInletTempC,
      projectedInletTempC,
      rack.maxSafeInletTempC
    );
    const tripEtaMinutes = minutesToCross(
      rack.baseInletTempC,
      projectedInletTempC,
      rack.criticalTripTempC
    );

    let thermalState: RackImpact['thermalState'] = 'NOMINAL';
    if (projectedInletTempC > rack.criticalTripTempC) {
      thermalState = 'CRITICAL_TRIP';
      reasons.push(
        `Inlet settles at ${projectedInletTempC}°C, above the ${rack.criticalTripTempC}°C trip limit. Throttling in about ${throttleEtaMinutes} min, emergency shed in about ${tripEtaMinutes} min.`
      );
    } else if (projectedInletTempC > rack.maxSafeInletTempC) {
      thermalState = 'THROTTLING';
      reasons.push(
        `Inlet settles at ${projectedInletTempC}°C, above the ${rack.maxSafeInletTempC}°C GPU throttle limit, in about ${throttleEtaMinutes} min.`
      );
    } else if (deltaTempC >= MODEL.elevatedDeltaC) {
      thermalState = 'ELEVATED';
      reasons.push(
        `Inlet rises ${deltaTempC}°C to ${projectedInletTempC}°C, still under the ${rack.maxSafeInletTempC}°C throttle limit.`
      );
    }

    let severity: RackImpact['severity'] = 'none';
    if (
      thermalState === 'CRITICAL_TRIP' ||
      thermalState === 'THROTTLING' ||
      powerRedundancy === 'OVERLOADED' ||
      powerRedundancy === 'NO_POWER'
    ) {
      severity = 'critical';
    } else if (
      thermalState === 'ELEVATED' ||
      powerRedundancy === 'SINGLE_CORDED' ||
      rack.status !== 'nominal'
    ) {
      severity = 'warning';
    }

    if (severity !== 'none') {
      impactedComponentIds.add(rack.id);
      for (const u of lostLoops) {
        shockwaveEdges.push({
          from: u.id,
          to: rack.id,
          hop: 1,
          kind: 'cooling',
          severity,
          label: `+${deltaTempC}°C`,
        });
      }
      for (const u of degradedLoops) {
        shockwaveEdges.push({
          from: u.id,
          to: rack.id,
          hop: 1,
          kind: 'cooling',
          severity,
          label: 'Degraded flow',
        });
      }
      for (const busId of [rack.primaryBus, rack.secondaryBus]) {
        if (busById.get(busId)?.status === 'offline') {
          shockwaveEdges.push({
            from: busId,
            to: rack.id,
            hop: 1,
            kind: 'power',
            severity,
            label:
              powerRedundancy === 'OVERLOADED'
                ? 'Bus overload'
                : powerRedundancy === 'NO_POWER'
                ? 'No power'
                : 'Single-corded',
          });
        }
      }
    }

    rackImpacts.push({
      rackId: rack.id,
      zone: rack.zone,
      workload: rack.workload,
      basePowerKw: rack.basePowerKw,
      effectivePowerKw: round1(power),
      baseInletTempC: rack.baseInletTempC,
      projectedInletTempC,
      deltaTempC,
      projectedExhaustTempC,
      maxSafeInletTempC: rack.maxSafeInletTempC,
      criticalTripTempC: rack.criticalTripTempC,
      uncooledHeatKw: round1(rackUncooledKw),
      powerRedundancy,
      thermalState,
      throttleEtaMinutes,
      tripEtaMinutes,
      thermalTauMinutes: MODEL.thermalTauMinutes,
      heldBy: heldBy.get(rack.id) ?? null,
      severity,
      reasons,
    });
  }

  // ── 5. Connect the physical impact to Jira work, Confluence runbooks and DCIM advisories ─────
  const touches = (ids: string[]) => ids.some((cid) => impactedComponentIds.has(cid));
  const impactedJiraIssues = state.jiraIssues.filter((i) => touches(i.componentIds));
  const relevantRunbooks = state.confluenceRunbooks.filter((rb) => touches(rb.componentIds));
  const relevantAdvisories = state.dcimAdvisories.filter((a) => touches(a.componentIds));
  const anchorOf = (ids: string[]) =>
    ids.find((c) => impactedComponentIds.has(c)) ?? state.facilityId;

  for (const issue of impactedJiraIssues) {
    shockwaveEdges.push({
      from: anchorOf(issue.componentIds),
      to: issue.key,
      hop: 2,
      kind: 'jira',
      severity: issue.issueType === 'release' ? 'critical' : 'warning',
      label: issue.issueType === 'release' ? 'Blocks release' : 'Linked work',
    });
  }
  for (const rb of relevantRunbooks) {
    shockwaveEdges.push({
      from: anchorOf(rb.componentIds),
      to: rb.id,
      hop: 3,
      kind: 'confluence',
      severity: 'warning',
      label: 'OEM runbook',
    });
  }
  for (const adv of relevantAdvisories) {
    shockwaveEdges.push({
      from: anchorOf(adv.componentIds),
      to: adv.externalId,
      hop: 3,
      kind: 'twg',
      severity: adv.severity === 'critical' ? 'critical' : 'warning',
      label: 'DCIM advisory',
    });
  }

  // ── 6. Single-failure contingencies from this state ──────────────────────────────────────────
  const contingencies: Contingency[] = withContingencies ? computeContingencies(state) : [];
  const unsurvivable = contingencies.filter((c) => !c.survivable);

  // ── 7. Ship-Confidence score, one explainable line at a time ─────────────────────────────────
  const S = MODEL.score;
  const scoreBreakdown: ScoreFactor[] = [];
  const blockers: string[] = [];
  const addFactor = (label: string, points: number) => {
    if (points !== 0) scoreBreakdown.push({ label, points });
  };

  const criticalRacks = rackImpacts.filter((r) => r.severity === 'critical');
  const warningRacks = rackImpacts.filter((r) => r.severity === 'warning');
  const throttlingRacks = rackImpacts.filter(
    (r) => r.thermalState === 'THROTTLING' || r.thermalState === 'CRITICAL_TRIP'
  );
  const overloadedRacks = rackImpacts.filter(
    (r) => r.powerRedundancy === 'OVERLOADED' || r.powerRedundancy === 'NO_POWER'
  );
  const everythingInService = coolingUnitsOut.length === 0 && allBusesNominal;

  if (coolingUnitsOut.length > 0) {
    addFactor(
      `Cooling not at full capacity: ${coolingUnitsOut.map((c) => c.id).join(', ')}`,
      S.coolingUnitOutOfService
    );
  }
  if (uncooledHeatKw > 0) {
    addFactor(`${uncooledHeatKw} kW of heat with no cooling path`, S.uncooledHeat);
    for (const z of zoneThermal.filter((zt) => zt.deficitKw > 0)) {
      blockers.push(
        `${z.zone} cooling is short ${z.deficitKw} kW: ${z.suppliedKw} kW available against a ${z.heatLoadKw} kW heat load.`
      );
    }
  } else if (coolingUnitsOut.length > 0) {
    blockers.push(
      `Cooling redundancy is consumed: ${coolingUnitsOut.map((c) => `${c.id} ${c.status}`).join(', ')}.`
    );
  }
  if (!powerRedundancyIntact) {
    addFactor('Power A+B redundancy lost', S.powerRedundancyLost);
    const down = state.powerBuses.filter((b) => b.status !== 'nominal').map((b) => b.id);
    blockers.push(
      down.length > 0
        ? `Power redundancy lost: ${down.join(', ')} out of service, surviving bus at ${singleBusFailoverLoadPct}% of its continuous limit.`
        : `Power redundancy lost: a single bus would carry ${singleBusFailoverLoadPct}% of its continuous limit if the other failed.`
    );
  }
  addFactor(
    `${throttlingRacks.length} rack(s) heading into thermal throttling`,
    throttlingRacks.length * S.perThrottlingRack
  );
  const trippingRacks = rackImpacts.filter((r) => r.thermalState === 'CRITICAL_TRIP');
  addFactor(
    `${trippingRacks.length} rack(s) will pass the emergency trip limit`,
    trippingRacks.length * S.perTrippingRack
  );
  addFactor(
    `${overloadedRacks.length} rack(s) overloaded or without power`,
    overloadedRacks.length * S.perOverloadedRack
  );
  addFactor(
    `${warningRacks.length} rack(s) with reduced margin`,
    warningRacks.length * S.perWarningRack
  );
  addFactor(
    `${state.activeHolds.length} active maintenance hold(s)`,
    state.activeHolds.length * S.perActiveHold
  );

  const blockedReleases =
    criticalRacks.length > 0 ? impactedJiraIssues.filter((i) => i.issueType === 'release') : [];
  if (blockedReleases.length > 0) {
    addFactor('A release targets impacted racks', S.releaseTargetsCriticalRacks);
    blockers.push(
      `${blockedReleases.map((r) => r.key).join(', ')} targets racks that are thermally or electrically impacted.`
    );
  }
  if (throttlingRacks.length > 0) {
    const hottest = [...throttlingRacks].sort(
      (a, b) => b.projectedInletTempC - a.projectedInletTempC
    )[0];
    const first = [...throttlingRacks].sort(
      (a, b) => (a.throttleEtaMinutes ?? 999) - (b.throttleEtaMinutes ?? 999)
    )[0];
    blockers.push(
      first.rackId === hottest.rackId
        ? `${throttlingRacks.length} rack(s) will throttle: ${first.rackId} first, in about ${first.throttleEtaMinutes} min, settling at ${hottest.projectedInletTempC}°C.`
        : `${throttlingRacks.length} rack(s) will throttle: ${first.rackId} first in about ${first.throttleEtaMinutes} min, ${hottest.rackId} peaking at ${hottest.projectedInletTempC}°C.`
    );
  }
  if (overloadedRacks.length > 0) {
    blockers.push(
      `${overloadedRacks.length} rack(s) are on an overloaded bus or have no power: ${overloadedRacks.map((r) => r.rackId).join(', ')}.`
    );
  }
  if (state.activeHolds.length > 0) {
    blockers.push(
      `Active maintenance hold(s): ${state.activeHolds.map((h) => `${h.issueKey} on ${h.componentId}`).join(', ')}.`
    );
  }
  // With everything in service, the only standing risk is a failure nothing could absorb.
  if (everythingInService && criticalRacks.length === 0 && unsurvivable.length > 0) {
    addFactor(
      `No spare for loss of ${unsurvivable.map((c) => c.componentId).join(', ')}`,
      S.noSpareForSingleFailure
    );
  }

  const score = clamp(
    S.base + scoreBreakdown.reduce((sum, f) => sum + f.points, 0),
    0,
    100
  );

  let verdict: DeploymentVerdictType = 'SHIP';
  if (score < S.holdBelow || criticalRacks.length > 0 || state.activeHolds.length > 0) {
    verdict = 'HOLD_DEPLOY';
  } else if (
    score < S.cautionBelow ||
    warningRacks.length > 0 ||
    !powerRedundancyIntact ||
    !coolingRedundancyIntact
  ) {
    verdict = 'CAUTION';
  }

  const recommendedActions: string[] = [];
  if (verdict === 'HOLD_DEPLOY') {
    recommendedActions.push(
      'Hold software and GPU deployments to the impacted racks until margins are restored.'
    );
    if (state.activeHolds.length === 0) {
      recommendedActions.push(
        'Create a Jira maintenance hold so CI pipelines and coding agents are blocked at the gate.'
      );
    }
    if (uncooledHeatKw > 0) {
      recommendedActions.push(
        `Shed or migrate at least ${uncooledHeatKw} kW from the affected zone, or restore cooling.`
      );
    }
    if (relevantRunbooks.length > 0) {
      recommendedActions.push(`Follow the runbook: "${relevantRunbooks[0].title}".`);
    }
  } else if (verdict === 'CAUTION') {
    recommendedActions.push(
      'Proceed with canary deployments only and watch inlet temperatures on the affected racks.'
    );
  } else {
    recommendedActions.push('All cooling units and both power buses are in service. Clear to deploy.');
    if (unsurvivable.length > 0) {
      recommendedActions.push(
        `Plan around ${unsurvivable[0].componentId}: ${unsurvivable[0].summary}`
      );
    }
  }

  const peakInletTempC = round1(Math.max(...rackImpacts.map((r) => r.projectedInletTempC)));
  const peakDeltaTempC = round1(Math.max(...rackImpacts.map((r) => r.deltaTempC), 0));
  const etas = rackImpacts
    .map((r) => r.throttleEtaMinutes)
    .filter((v): v is number => v !== null);
  const minThrottleEtaMinutes = etas.length > 0 ? Math.min(...etas) : null;

  const headline =
    verdict === 'HOLD_DEPLOY'
      ? criticalRacks.length > 0
        ? `Hold deploy: ${criticalRacks.length} rack(s) in the blast radius.`
        : state.activeHolds.length > 0
        ? `Hold deploy: maintenance hold ${state.activeHolds[0].issueKey} is active.`
        : !powerRedundancyIntact
        ? 'Hold deploy: power redundancy is lost.'
        : 'Hold deploy: facility margins are too thin.'
      : verdict === 'CAUTION'
      ? 'Caution: redundancy is reduced. Canary deployments only.'
      : 'Clear to ship: all cooling and power feeds are in service.';

  return {
    evaluatedAt: new Date().toISOString(),
    triggerComponentId,
    triggerScenario,
    shipConfidenceScore: score,
    scoreBreakdown,
    verdict,
    headline,
    metrics: {
      totalHallLoadKw: round1(totalHallLoadKw),
      activeCoolingCapacityKw: round1(activeCoolingCapacityKw),
      coolingHeadroomKw: round1(activeCoolingCapacityKw - totalHallLoadKw),
      uncooledHeatKw,
      coolingRedundancyIntact,
      activePowerCapacityKw: round1(activePowerCapacityKw),
      singleBusFailoverLoadPct,
      failoverSpareKw,
      powerRedundancyIntact,
      peakInletTempC,
      peakDeltaTempC,
      minThrottleEtaMinutes,
      affectedRackCount: criticalRacks.length + warningRacks.length,
      criticalRackCount: criticalRacks.length,
      blockedReleaseCount: blockedReleases.length,
    },
    zoneThermal,
    busLoads,
    rackImpacts,
    shockwaveEdges,
    impactedJiraIssues,
    relevantRunbooks,
    relevantAdvisories,
    contingencies,
    blockers,
    recommendedActions,
  };
}

/**
 * N-1 analysis: take each in-service cooling unit and power bus offline in turn and record what
 * happens. A failure is survivable when no rack ends up throttling, overloaded or unpowered.
 */
export function computeContingencies(state: FacilityState): Contingency[] {
  const candidates: Array<{ id: string; kind: Contingency['kind'] }> = [
    ...state.coolingUnits
      .filter((c) => c.status !== 'offline')
      .map((c) => ({ id: c.id, kind: 'cooling' as const })),
    ...state.powerBuses
      .filter((p) => p.status !== 'offline')
      .map((p) => ({ id: p.id, kind: 'power' as const })),
  ];

  const results = candidates.map(({ id, kind }) => {
    const simulated = applyComponentScenario(state, id, 'offline');
    const blast = computeBlastRadius(simulated, id, 'offline', { contingencies: false });
    const critical = blast.rackImpacts.filter((r) => r.severity === 'critical');
    const survivable = critical.length === 0;
    const eta = blast.metrics.minThrottleEtaMinutes;
    const summary = survivable
      ? kind === 'power'
        ? `Loss of ${id} is survivable: the other bus carries the hall at ${blast.metrics.singleBusFailoverLoadPct}% of its continuous limit, with no redundancy left.`
        : `Loss of ${id} is survivable: peak inlet ${blast.metrics.peakInletTempC}°C, under the throttle limit.`
      : kind === 'power'
      ? `Loss of ${id} overloads the surviving bus or drops power to ${critical.length} rack(s).`
      : `Loss of ${id} leaves ${blast.metrics.uncooledHeatKw} kW uncooled: ${critical.length} rack(s) throttle${eta !== null ? ` within about ${eta} min` : ''}.`;
    return {
      componentId: id,
      kind,
      survivable,
      verdict: blast.verdict,
      shipConfidenceScore: blast.shipConfidenceScore,
      criticalRackIds: critical.map((r) => r.rackId),
      peakInletTempC: blast.metrics.peakInletTempC,
      minThrottleEtaMinutes: eta,
      summary,
    };
  });

  return results.sort((a, b) => a.shipConfidenceScore - b.shipConfidenceScore);
}

/**
 * The deployment gate. Adds the workload's power to the target racks, re-runs the model, and
 * answers for those racks specifically. Fails closed: an unknown target is a HOLD, never a SHIP.
 */
function evaluateNow(
  state: FacilityState,
  targetRackOrZone: string,
  workloadName: string,
  additionalPowerKw = 12
): DeploymentWindowCheck {
  const target = targetRackOrZone.trim().toUpperCase();
  const extraKw = Number.isFinite(additionalPowerKw) ? Math.max(0, additionalPowerKw) : 12;
  const simState = cloneState(state);

  // A target is ALL, a zone, one rack, or a comma-separated list of racks (a release that spans
  // several racks is one question: the whole load lands on the hall at once).
  const listed = target.split(',').map((t) => t.trim()).filter(Boolean);
  const targetRacks = simState.racks.filter((r) => {
    if (target === 'ALL' || target === simState.facilityId) return true;
    if (target === 'ZONE-A' || target === 'ZONE-B') return r.zone === target;
    return listed.includes(r.id);
  });
  const isList = listed.length > 1;
  const unknownInList = isList && new Set(listed).size !== targetRacks.length;

  if (targetRacks.length === 0 || unknownInList) {
    const known = [...state.racks.map((r) => r.id), ...ZONES, 'ALL'].join(', ');
    return {
      targetRackOrZone: target,
      workloadName,
      additionalPowerKw: extraKw,
      verdict: 'HOLD_DEPLOY',
      shipConfidenceScore: 0,
      safeToDeploy: false,
      summary: `Blocked: "${target}" is not a rack or zone in ${state.facilityId}, so its physical state cannot be verified.`,
      blockers: [`Unknown deployment target "${target}". Valid targets: ${known}.`],
      cautions: [],
      margins: null,
      affectedRacks: [],
      linkedJiraIssues: [],
      linkedRunbooks: [],
      linkedAdvisories: [],
      activeHolds: [],
      expectedRuntimeHours: 0,
      plannedMaintenance: [],
    };
  }

  const before = computeBlastRadius(state);
  for (const r of targetRacks) r.extraPowerKw += extraKw / targetRacks.length;
  const after = computeBlastRadius(simState);

  const targetIds = new Set(targetRacks.map((r) => r.id));
  const targetImpacts = after.rackImpacts.filter((ri) => targetIds.has(ri.rackId));
  const targetZones = new Set(targetRacks.map((r) => r.zone));
  const targetComponentIds = new Set<string>(targetIds);
  for (const r of targetRacks) {
    for (const c of r.coolingUnits) targetComponentIds.add(c);
    targetComponentIds.add(r.primaryBus);
    targetComponentIds.add(r.secondaryBus);
  }
  const touchesTarget = (ids: string[]) => ids.some((id) => targetComponentIds.has(id));

  const blockers: string[] = [];
  const cautions: string[] = [];

  const holds = state.activeHolds.filter((h) =>
    (h.coveredRackIds ?? racksDependingOn(state, h.componentId)).some((id) => targetIds.has(id))
  );
  for (const h of holds) {
    blockers.push(`Maintenance hold ${h.issueKey} on ${h.componentId} covers this target: ${h.reason}`);
  }
  for (const ri of targetImpacts.filter((r) => r.severity === 'critical')) {
    blockers.push(`${ri.rackId}: ${ri.reasons[ri.reasons.length - 1]}`);
  }
  // A zone short of cooling is a blocker in its own right, before any rack has crossed a limit.
  for (const z of after.zoneThermal) {
    if (targetRacks.some((r) => r.zone === z.zone) && z.deficitKw > 0) {
      blockers.push(
        `${z.zone} would have ${round1(z.deficitKw)} kW of heat with no cooling path (${round1(z.heatLoadKw)} kW load).`
      );
    }
  }
  if (!after.metrics.powerRedundancyIntact) {
    blockers.push(
      after.busLoads.some((b) => b.status !== 'nominal')
        ? `Power redundancy is already lost; the surviving bus would sit at ${after.metrics.singleBusFailoverLoadPct}% of its continuous limit.`
        : `This workload removes power redundancy: a single bus would carry ${after.metrics.singleBusFailoverLoadPct}% of its continuous limit.`
    );
  }

  for (const ri of targetImpacts.filter((r) => r.severity === 'warning')) {
    cautions.push(`${ri.rackId}: ${ri.reasons[ri.reasons.length - 1]}`);
  }
  // Does this workload turn a failure the hall could absorb into one it cannot?
  for (const c of after.contingencies) {
    const was = before.contingencies.find((b) => b.componentId === c.componentId);
    if (!c.survivable && was?.survivable) {
      cautions.push(
        `After this deployment the hall can no longer absorb the loss of ${c.componentId}.`
      );
    }
  }
  // Advisories count when they name a target rack, the primary cooling unit of a target zone,
  // or (critical ones only) a bus feeding the target.
  const advisoryScope = new Set<string>(targetIds);
  for (const u of state.coolingUnits) {
    if (targetZones.has(u.primaryZone)) advisoryScope.add(u.id);
  }
  const busIds = new Set(state.powerBuses.map((b) => b.id));
  const openAdvisories = state.dcimAdvisories.filter(
    (a) =>
      a.severity !== 'info' &&
      a.componentIds.some(
        (id) =>
          advisoryScope.has(id) ||
          (a.severity === 'critical' && busIds.has(id) && targetComponentIds.has(id))
      )
  );
  for (const a of openAdvisories) {
    cautions.push(`Open DCIM advisory (${a.severity}): ${a.title}`);
  }
  const elsewhere = after.rackImpacts.filter(
    (ri) => ri.severity === 'critical' && !targetIds.has(ri.rackId)
  );
  if (elsewhere.length > 0) {
    cautions.push(
      `${elsewhere.length} rack(s) outside the target are in a critical state: ${elsewhere.map((r) => r.rackId).join(', ')}.`
    );
  }

  let verdict: DeploymentVerdictType = 'SHIP';
  if (blockers.length > 0) verdict = 'HOLD_DEPLOY';
  else if (cautions.length > 0) verdict = 'CAUTION';

  const peak = Math.max(...targetImpacts.map((r) => r.projectedInletTempC));
  const limit = Math.min(...targetImpacts.map((r) => r.maxSafeInletTempC));
  const zoneSpare = after.zoneThermal
    .filter((z) => targetZones.has(z.zone))
    .reduce((min, z) => Math.min(min, z.spareKw - z.deficitKw), Infinity);

  const label = `"${workloadName}" (+${round1(extraKw)} kW) on ${target}`;
  const summary =
    verdict === 'HOLD_DEPLOY'
      ? `Blocked: do not deploy ${label}. ${blockers[0]}`
      : verdict === 'CAUTION'
      ? `Caution: ${label} fits the thermal and power envelope, but ${cautions.length} condition(s) need a look first. ${cautions[0]}`
      : `Approved: ${label} peaks at ${round1(peak)}°C inlet against a ${limit}°C limit, with power redundancy intact.`;

  return {
    targetRackOrZone: target,
    workloadName,
    additionalPowerKw: round1(extraKw),
    verdict,
    shipConfidenceScore: after.shipConfidenceScore,
    safeToDeploy: verdict === 'SHIP',
    summary,
    blockers,
    cautions,
    margins: {
      targetPeakInletTempC: round1(peak),
      inletThrottleLimitC: limit,
      zoneCoolingSpareKw: round1(zoneSpare),
      failoverBusSpareKw: after.metrics.failoverSpareKw,
    },
    affectedRacks: targetImpacts,
    linkedJiraIssues: state.jiraIssues.filter((i) => touchesTarget(i.componentIds)),
    linkedRunbooks: state.confluenceRunbooks.filter((rb) => touchesTarget(rb.componentIds)),
    linkedAdvisories: openAdvisories,
    activeHolds: holds,
    expectedRuntimeHours: 0,
    plannedMaintenance: [],
  };
}

function hoursText(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return `${Math.round(hours * 10) / 10} h`;
}

/**
 * The deploy gate. Answers for this moment, and, when the caller says how long the workload
 * will run, for every planned maintenance window inside that runtime: the hall is re-evaluated
 * with the scheduled component out of service and the workload still drawing power. A job that
 * is safe to start but would be caught by a pump repair four hours in is not safe to deploy.
 */
export function evaluateDeploymentWindow(
  state: FacilityState,
  targetRackOrZone: string,
  workloadName: string,
  additionalPowerKw = 12,
  options: { runtimeHours?: number; now?: Date } = {}
): DeploymentWindowCheck {
  const check = evaluateNow(state, targetRackOrZone, workloadName, additionalPowerKw);
  const runtime =
    Number.isFinite(options.runtimeHours) && (options.runtimeHours as number) > 0
      ? Math.min(options.runtimeHours as number, 24 * 30)
      : 0;
  const withRuntime = { ...check, expectedRuntimeHours: runtime };
  if (!check.margins) return withRuntime;

  // Windows that are under way count even when no runtime is given: "right now" includes them.
  const now = (options.now ?? new Date()).getTime();
  const until = now + runtime * 3_600_000;
  const blockers = [...check.blockers];
  const cautions = [...check.cautions];
  const relevant: MaintenanceWindow[] = [];
  const severityNow = new Map(check.affectedRacks.map((r) => [r.rackId, r.severity]));

  const windows = [...(state.maintenanceWindows ?? [])].sort((a, b) =>
    String(a.startsAt).localeCompare(String(b.startsAt))
  );
  for (const w of windows) {
    const start = new Date(w.startsAt).getTime();
    const end = new Date(w.endsAt).getTime();
    const ref = w.issueKey ? ` (${w.issueKey})` : '';
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      // A window that cannot be placed in time cannot be ruled out either.
      cautions.push(`Planned maintenance on ${w.componentId}${ref} has no readable dates, so it could not be checked.`);
      relevant.push(w);
      continue;
    }
    if (end <= now || start > until) continue;
    const underWay = start <= now;
    const lead = underWay
      ? `Planned maintenance on ${w.componentId}${ref} is under way.`
      : `Planned maintenance on ${w.componentId}${ref} starts in ${hoursText((start - now) / 3_600_000)}, inside this workload's ${hoursText(runtime)} runtime.`;

    if (!findComponentKind(state, w.componentId)) {
      cautions.push(`${lead} RackTwin does not know that component, so its effect could not be checked.`);
      relevant.push(w);
      continue;
    }
    const during = evaluateNow(
      applyComponentScenario(state, w.componentId, 'offline'),
      targetRackOrZone,
      workloadName,
      additionalPowerKw
    );
    const newBlockers = during.blockers.filter((b) => !check.blockers.includes(b));
    const worse = during.affectedRacks.filter(
      (r) => r.severity === 'warning' && (severityNow.get(r.rackId) ?? 'none') === 'none'
    );
    if (newBlockers.length > 0) {
      blockers.push(`${lead} With ${w.componentId} out of service: ${newBlockers[0]}`);
      relevant.push(w);
    } else if (worse.length > 0) {
      cautions.push(
        `${lead} ${worse.length} target rack(s) would run with reduced margin while it is out.`
      );
      relevant.push(w);
    }
  }

  if (relevant.length === 0) return withRuntime;

  const verdict: DeploymentVerdictType = blockers.length > 0 ? 'HOLD_DEPLOY' : 'CAUTION';
  const label = `"${workloadName}" (+${check.additionalPowerKw} kW) on ${check.targetRackOrZone}`;
  const added = blockers.length > check.blockers.length ? blockers : cautions;
  const news = added[added.length - 1];
  return {
    ...check,
    verdict,
    safeToDeploy: false,
    blockers,
    cautions,
    // If the hall already had something to say, that stays the lead and the window is added.
    summary:
      check.verdict !== 'SHIP'
        ? `${check.summary} ${verdict === 'HOLD_DEPLOY' && check.verdict !== 'HOLD_DEPLOY' ? 'Blocked: ' : 'Also: '}${news}`
        : verdict === 'HOLD_DEPLOY'
          ? `Blocked: do not deploy ${label}. ${news}`
          : `Caution: ${label} is safe to start, but planned maintenance needs a look first. ${news}`,
    expectedRuntimeHours: runtime,
    plannedMaintenance: relevant,
  };
}

/** A gate answer for a request that could not be evaluated. Never a SHIP. */
export function refusedDeploymentCheck(
  targetRackOrZone: string,
  workloadName: string,
  reason: string
): DeploymentWindowCheck {
  return {
    targetRackOrZone: targetRackOrZone.trim().toUpperCase(),
    workloadName,
    additionalPowerKw: 0,
    verdict: 'HOLD_DEPLOY',
    shipConfidenceScore: 0,
    safeToDeploy: false,
    summary: `Blocked: ${reason}`,
    blockers: [reason],
    cautions: [],
    margins: null,
    affectedRacks: [],
    linkedJiraIssues: [],
    linkedRunbooks: [],
    linkedAdvisories: [],
    activeHolds: [],
    expectedRuntimeHours: 0,
    plannedMaintenance: [],
  };
}
