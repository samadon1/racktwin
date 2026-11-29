import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPreset,
  placeHold,
  releaseHold,
  resetFacility,
} from '../src/scenarios';
import {
  MODEL,
  applyComponentScenario,
  computeBlastRadius,
  computeContingencies,
  evaluateDeploymentWindow,
  inletAtMinute,
  racksDependingOn,
} from '../src/simulation';
import { createInitialFacilityState } from '../src/topology';

const nominal = () => createInitialFacilityState();
const rack = (blast: ReturnType<typeof computeBlastRadius>, id: string) => {
  const found = blast.rackImpacts.find((r) => r.rackId === id);
  assert.ok(found, `rack ${id} missing`);
  return found;
};
const hold = (componentId: string, issueKey = 'DC-900') => ({
  id: 'hold-1',
  issueKey,
  issueUrl: '',
  componentId,
  reason: 'test hold',
  createdAt: '2026-11-29T00:00:00Z',
  isLive: false,
});

// ── Nominal hall ────────────────────────────────────────────────────────────────────────────

test('nominal hall is clear to ship and every point of the score is explained', () => {
  const blast = computeBlastRadius(nominal());
  assert.equal(blast.verdict, 'SHIP');
  assert.equal(blast.shipConfidenceScore, 94);
  assert.equal(blast.metrics.coolingRedundancyIntact, true);
  assert.equal(blast.metrics.powerRedundancyIntact, true);
  assert.equal(blast.metrics.affectedRackCount, 0);
  assert.equal(blast.metrics.uncooledHeatKw, 0);
  assert.equal(blast.blockers.length, 0);

  const explained = blast.scoreBreakdown.reduce((sum: number, f) => sum + f.points, MODEL.score.base);
  assert.equal(explained, blast.shipConfidenceScore);
});

test('heat balance closes: every zone is fully supplied and totals match the rack loads', () => {
  const state = nominal();
  const blast = computeBlastRadius(state);
  const rackTotal = state.racks.reduce((sum, r) => sum + r.basePowerKw, 0);
  assert.equal(blast.metrics.totalHallLoadKw, rackTotal);
  for (const z of blast.zoneThermal) {
    assert.equal(z.deficitKw, 0);
    assert.equal(z.suppliedKw, z.heatLoadKw);
  }
  const busTotal = blast.busLoads.reduce((sum, b) => sum + b.loadKw, 0);
  assert.equal(busTotal, rackTotal, 'the two buses share the whole hall load');
});

test('power is genuinely redundant at nominal: one bus can carry the hall within its continuous limit', () => {
  const blast = computeBlastRadius(nominal());
  assert.ok(blast.metrics.singleBusFailoverLoadPct < 100);
  assert.ok(blast.metrics.failoverSpareKw > 0);
});

// ── N-1 contingency analysis ────────────────────────────────────────────────────────────────

test('contingency analysis finds CRAC-02 as the one single failure the hall cannot absorb', () => {
  const contingencies = computeContingencies(nominal());
  assert.equal(contingencies.length, 5, 'three cooling units and two buses');
  const unsurvivable = contingencies.filter((c) => !c.survivable).map((c) => c.componentId);
  assert.deepEqual(unsurvivable, ['CRAC-02']);
  assert.equal(contingencies[0].componentId, 'CRAC-02', 'worst failure is listed first');
  assert.deepEqual(contingencies[0].criticalRackIds, ['RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4']);
});

test('the standing CRAC-02 risk is what holds the nominal score at 94', () => {
  const blast = computeBlastRadius(nominal());
  assert.deepEqual(blast.scoreBreakdown, [
    { label: 'No spare for loss of CRAC-02', points: MODEL.score.noSpareForSingleFailure },
  ]);
});

// ── CRAC-02 offline: the headline scenario ──────────────────────────────────────────────────

test('CRAC-02 offline leaves Zone B 61 kW short and puts all four GB200 racks into throttling', () => {
  const state = applyComponentScenario(nominal(), 'CRAC-02', 'offline');
  const blast = computeBlastRadius(state, 'CRAC-02', 'offline');

  assert.equal(blast.verdict, 'HOLD_DEPLOY');
  assert.ok(blast.shipConfidenceScore <= 35, `score ${blast.shipConfidenceScore}`);
  assert.equal(blast.metrics.coolingRedundancyIntact, false);

  const zoneB = blast.zoneThermal.find((z) => z.zone === 'ZONE-B')!;
  assert.equal(zoneB.heatLoadKw, 171);
  assert.equal(zoneB.suppliedKw, 110, 'only CRAC-03 is left for Zone B');
  assert.equal(zoneB.deficitKw, 61);
  assert.equal(blast.metrics.uncooledHeatKw, 61);

  for (const id of ['RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4']) {
    const r = rack(blast, id);
    assert.equal(r.severity, 'critical');
    assert.equal(r.thermalState, 'THROTTLING');
    assert.ok(r.projectedInletTempC > r.maxSafeInletTempC);
    assert.ok(r.throttleEtaMinutes !== null && r.throttleEtaMinutes > 0);
  }
  for (const id of ['RACK-A1', 'RACK-A2', 'RACK-A3', 'RACK-A4']) {
    assert.notEqual(rack(blast, id).severity, 'critical', `${id} is in Zone A and stays cooled`);
  }

  assert.ok(blast.impactedJiraIssues.some((i) => i.key === 'REL-420'), 'release is linked');
  assert.equal(blast.metrics.blockedReleaseCount, 1);
  assert.ok(blast.relevantRunbooks.some((rb) => rb.oemVendor === 'Vertiv'));
  assert.ok(blast.relevantAdvisories.some((a) => a.externalId === 'dcim-adv-2026-041'));
});

test('the warmest rack throttles first and the ETA follows the first-order thermal model', () => {
  const state = applyComponentScenario(nominal(), 'CRAC-02', 'offline');
  const blast = computeBlastRadius(state, 'CRAC-02', 'offline');
  const b1 = rack(blast, 'RACK-B1');
  const b4 = rack(blast, 'RACK-B4');
  assert.ok(b4.throttleEtaMinutes! < b1.throttleEtaMinutes!, 'B4 has the least margin');
  assert.equal(blast.metrics.minThrottleEtaMinutes, b4.throttleEtaMinutes);

  // The curve must actually cross the limit at the reported ETA (to within rounding).
  const eta = b4.throttleEtaMinutes!;
  assert.ok(inletAtMinute(b4, eta - 1) < b4.maxSafeInletTempC);
  assert.ok(inletAtMinute(b4, eta + 1) > b4.maxSafeInletTempC);
  assert.equal(inletAtMinute(b4, 0), b4.baseInletTempC);
  assert.ok(Math.abs(inletAtMinute(b4, 600) - b4.projectedInletTempC) < 0.01);
  assert.equal(b4.tripEtaMinutes, null, 'B4 settles below the 35°C trip limit');
});

test('shockwave edges run from the failed unit to racks, then Jira, then runbooks and advisories', () => {
  const state = applyComponentScenario(nominal(), 'CRAC-02', 'offline');
  const blast = computeBlastRadius(state, 'CRAC-02', 'offline');
  const hop1 = blast.shockwaveEdges.filter((e) => e.hop === 1);
  assert.ok(hop1.every((e) => e.from === 'CRAC-02' && e.kind === 'cooling'));
  assert.deepEqual(
    hop1.filter((e) => e.severity === 'critical').map((e) => e.to).sort(),
    ['RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4']
  );
  assert.ok(blast.shockwaveEdges.some((e) => e.hop === 2 && e.kind === 'jira' && e.to === 'REL-420'));
  assert.ok(blast.shockwaveEdges.some((e) => e.hop === 3 && e.kind === 'confluence'));
  assert.ok(blast.shockwaveEdges.some((e) => e.hop === 3 && e.kind === 'twg'));
});

test('a compound failure (CRAC-02 offline plus a RACK-B4 spike) drives RACK-B4 past the trip limit', () => {
  const { state } = applyPreset(nominal(), 'cascading-compound');
  const b4 = rack(computeBlastRadius(state), 'RACK-B4');
  assert.equal(b4.thermalState, 'CRITICAL_TRIP');
  assert.ok(b4.tripEtaMinutes !== null && b4.tripEtaMinutes > b4.throttleEtaMinutes!);
});

// ── Other cooling failures ──────────────────────────────────────────────────────────────────

test('CRAC-01 offline is absorbed through the CRAC-02 cross-tie: warm but no throttling', () => {
  const blast = computeBlastRadius(applyComponentScenario(nominal(), 'CRAC-01', 'offline'));
  assert.equal(blast.verdict, 'CAUTION');
  assert.equal(blast.metrics.criticalRackCount, 0);
  const zoneA = blast.zoneThermal.find((z) => z.zone === 'ZONE-A')!;
  assert.equal(zoneA.suppliedKw, 100, 'limited by the 100 kW cross-tie manifold');
  assert.ok(rack(blast, 'RACK-A2').projectedInletTempC < 30);
});

test('a degraded cooling unit costs redundancy but not cooling', () => {
  const blast = computeBlastRadius(applyComponentScenario(nominal(), 'CRAC-02', 'degraded'));
  assert.equal(blast.verdict, 'CAUTION');
  assert.equal(blast.metrics.uncooledHeatKw, 0);
  assert.equal(blast.metrics.coolingRedundancyIntact, false);
});

// ── Power ───────────────────────────────────────────────────────────────────────────────────

test('PDU-B offline single-cords every rack and holds deployments, without overloading PDU-A', () => {
  const blast = computeBlastRadius(applyComponentScenario(nominal(), 'PDU-B', 'offline'));
  assert.equal(blast.verdict, 'HOLD_DEPLOY');
  assert.equal(blast.metrics.powerRedundancyIntact, false);
  assert.ok(blast.rackImpacts.every((r) => r.powerRedundancy === 'SINGLE_CORDED'));
  const pduA = blast.busLoads.find((b) => b.busId === 'PDU-A')!;
  assert.equal(pduA.loadKw, 284, 'PDU-A carries the whole hall');
  assert.ok(pduA.loadKw < pduA.continuousLimitKw);
});

test('a single bus pushed past its continuous limit is reported as overloaded', () => {
  let state = applyComponentScenario(nominal(), 'PDU-B', 'offline');
  for (const r of state.racks) r.extraPowerKw = 6; // +48 kW across the hall = 332 kW on one bus
  const blast = computeBlastRadius(state);
  assert.ok(blast.rackImpacts.every((r) => r.powerRedundancy === 'OVERLOADED'));
  assert.ok(blast.metrics.singleBusFailoverLoadPct > 100);
});

test('both buses offline leaves racks without power and without heat load', () => {
  let state = applyComponentScenario(nominal(), 'PDU-A', 'offline');
  state = applyComponentScenario(state, 'PDU-B', 'offline');
  const blast = computeBlastRadius(state);
  assert.ok(blast.rackImpacts.every((r) => r.powerRedundancy === 'NO_POWER'));
  assert.equal(blast.metrics.totalHallLoadKw, 0);
  assert.equal(blast.verdict, 'HOLD_DEPLOY');
});

// ── Deployment gate ─────────────────────────────────────────────────────────────────────────

test('gate approves a modest Zone A workload on a healthy hall', () => {
  const gate = evaluateDeploymentWindow(nominal(), 'ZONE-A', 'Inference-Canary', 12);
  assert.equal(gate.verdict, 'SHIP');
  assert.equal(gate.safeToDeploy, true);
  assert.deepEqual(gate.blockers, []);
  assert.ok(gate.margins!.targetPeakInletTempC < gate.margins!.inletThrottleLimitC);
});

test('gate returns CAUTION for RACK-B4 at nominal because open DCIM advisories name it', () => {
  const gate = evaluateDeploymentWindow(nominal(), 'RACK-B4', 'LLM-Cluster-v4.2', 12);
  assert.equal(gate.verdict, 'CAUTION');
  assert.equal(gate.safeToDeploy, false);
  assert.ok(gate.linkedAdvisories.some((a) => a.externalId === 'dcim-adv-2026-052'));
  assert.ok(gate.cautions.some((c) => c.includes('Manifold Pressure')));
});

test('gate blocks LLM-Cluster-v4.2 on RACK-B4 while CRAC-02 is offline', () => {
  const state = applyComponentScenario(nominal(), 'CRAC-02', 'offline');
  const gate = evaluateDeploymentWindow(state, 'RACK-B4', 'LLM-Cluster-v4.2', 12);
  assert.equal(gate.verdict, 'HOLD_DEPLOY');
  assert.equal(gate.safeToDeploy, false);
  assert.ok(gate.blockers.length > 0);
  assert.ok(gate.summary.startsWith('Blocked'));
  assert.ok(gate.linkedJiraIssues.some((i) => i.key === 'REL-420'));
});

test('gate judges the target, not the whole hall: Zone A stays deployable while Zone B is down', () => {
  const state = applyComponentScenario(nominal(), 'CRAC-02', 'offline');
  const gate = evaluateDeploymentWindow(state, 'ZONE-A', 'Inference-Canary', 12);
  assert.equal(gate.verdict, 'CAUTION', 'allowed, with a warning about the other zone');
  assert.ok(gate.cautions.some((c) => c.includes('outside the target')));
});

test('gate blocks a workload large enough to remove power redundancy', () => {
  const gate = evaluateDeploymentWindow(nominal(), 'ZONE-A', 'Big-Batch', 60);
  assert.equal(gate.verdict, 'HOLD_DEPLOY');
  assert.ok(gate.blockers.some((b) => b.includes('removes power redundancy')));
  assert.ok(gate.margins!.failoverBusSpareKw < 0);
});

test('gate warns when a workload turns a survivable failure into an unsurvivable one', () => {
  const gate = evaluateDeploymentWindow(nominal(), 'ZONE-B', 'LLM-Cluster-v4.2', 24);
  assert.equal(gate.verdict, 'CAUTION');
  assert.ok(gate.cautions.some((c) => c.includes('can no longer absorb the loss of CRAC-03')));
});

test('gate fails closed on a target it does not know', () => {
  for (const target of ['RACK-Z9', '', 'us-east-1']) {
    const gate = evaluateDeploymentWindow(nominal(), target, 'job', 5);
    assert.equal(gate.verdict, 'HOLD_DEPLOY', `target "${target}"`);
    assert.equal(gate.safeToDeploy, false);
    assert.equal(gate.margins, null);
  }
});

test('gate does not mutate the facility state it is given', () => {
  const state = nominal();
  const before = JSON.stringify(state);
  evaluateDeploymentWindow(state, 'ALL', 'job', 40);
  computeBlastRadius(state);
  assert.equal(JSON.stringify(state), before);
});

// ── Maintenance holds ───────────────────────────────────────────────────────────────────────

test('a hold on CRAC-02 covers exactly the racks that depend on it', () => {
  const state = nominal();
  assert.deepEqual(racksDependingOn(state, 'CRAC-02'), [
    'RACK-A1', 'RACK-A2', 'RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4',
  ]);
  assert.deepEqual(racksDependingOn(state, 'RACK-B4'), ['RACK-B4']);
  assert.equal(racksDependingOn(state, 'PDU-A').length, 8);
});

test('a hold blocks the racks it covers and nothing else, and releasing it reopens the gate', () => {
  const { state: held, hold: placed } = placeHold(nominal(), hold('CRAC-03'));
  assert.deepEqual(placed.coveredRackIds, ['RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4']);

  const blocked = evaluateDeploymentWindow(held, 'RACK-B2', 'job', 5);
  assert.equal(blocked.verdict, 'HOLD_DEPLOY');
  assert.ok(blocked.blockers[0].includes('DC-900'));
  assert.equal(blocked.activeHolds.length, 1);

  const elsewhere = evaluateDeploymentWindow(held, 'RACK-A3', 'job', 5);
  assert.equal(elsewhere.verdict, 'SHIP', 'RACK-A3 does not depend on CRAC-03');

  assert.equal(computeBlastRadius(held).verdict, 'HOLD_DEPLOY');
  assert.equal(rack(computeBlastRadius(held), 'RACK-B2').heldBy, 'DC-900');

  const { state: reopened, released } = releaseHold(held, 'dc-900');
  assert.equal(released?.issueKey, 'DC-900');
  assert.equal(reopened.activeHolds.length, 0);
  assert.equal(evaluateDeploymentWindow(reopened, 'RACK-B2', 'job', 5).activeHolds.length, 0);
  assert.equal(
    reopened.jiraIssues.find((i) => i.key === 'DC-900')?.status,
    'Hold released',
    'the issue stays in the ledger as an audit trail'
  );
});

test('releasing a hold that does not exist changes nothing', () => {
  const state = nominal();
  const { state: same, released } = releaseHold(state, 'NOPE-1');
  assert.equal(released, null);
  assert.equal(same, state);
});

// ── Presets and reset ───────────────────────────────────────────────────────────────────────

test('presets start from a clean hall each time and keep active holds', () => {
  const { state: held } = placeHold(nominal(), hold('RACK-A1'));
  const first = applyPreset(held, 'pdu-b-fault');
  const second = applyPreset(first.state, 'crac-02-offline');
  assert.equal(second.triggerId, 'CRAC-02');
  assert.equal(second.state.powerBuses.find((p) => p.id === 'PDU-B')?.status, 'nominal');
  assert.equal(second.state.coolingUnits.find((c) => c.id === 'CRAC-02')?.status, 'offline');
  assert.equal(second.state.activeHolds.length, 1, 'a preset must not silently drop a hold');

  const reset = resetFacility(second.state);
  assert.equal(reset.activeHolds.length, 0);
  assert.equal(computeBlastRadius(reset).verdict, 'SHIP');
});

test('an unknown component or preset leaves the hall untouched', () => {
  const state = nominal();
  assert.deepEqual(applyComponentScenario(state, 'CRAC-99', 'offline'), state);
  assert.deepEqual(applyPreset(state, 'no-such-preset').state, state);
});

test('the engine is deterministic: the same state always gives the same answer', () => {
  const strip = (b: ReturnType<typeof computeBlastRadius>) => ({ ...b, evaluatedAt: '' });
  const state = applyComponentScenario(nominal(), 'CRAC-02', 'offline');
  assert.deepEqual(strip(computeBlastRadius(state)), strip(computeBlastRadius(state)));
});

test('a rack heading past its trip limit costs more than one that only throttles', () => {
  const single = computeBlastRadius(applyComponentScenario(nominal(), 'CRAC-02', 'offline'));
  const compound = computeBlastRadius(applyPreset(nominal(), 'cascading-compound').state);
  assert.equal(
    compound.shipConfidenceScore,
    single.shipConfidenceScore + MODEL.score.perTrippingRack
  );
});
