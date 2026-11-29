/**
 * Handler tests. These run the real resolver, action and connector code against an in-memory
 * Atlassian site (tests/fakes), so the full path from a tool call to storage, Jira, Confluence
 * and Teamwork Graph is exercised without a Forge login.
 */
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import {
  checkRackBlastRadius,
  createMaintenanceHold,
  getFacilityTelemetry,
  releaseMaintenanceHold,
  verifyDeploymentWindow,
} from '../src/actions';
import { handler } from '../src/index';
import { handler as pipelineGate } from '../src/pipelineGate';
import { onConnectionChange } from '../src/twgConnector';
import { resetSite, site } from './fakes/site';

const CONTEXT = {
  siteUrl: 'https://fake.atlassian.net',
  moduleKey: 'racktwin-command-center',
  extension: { project: { key: 'OPS' } },
};

/** Calls a resolver function the way the Custom UI bridge does. */
const invoke = (functionKey: string, payload: Record<string, unknown> = {}, context: object = CONTEXT) =>
  (handler as any)({ call: { functionKey, payload }, context }, {}) as Promise<any>;

const writes = () => site.requests.filter((r) => r.method !== 'GET' && r.product !== 'graph');

beforeEach(() => {
  resetSite();
});

test('a fresh install loads the nominal hall without touching Jira or Confluence', async () => {
  const res = await invoke('getDashboardState');
  assert.equal(res.blast.verdict, 'SHIP');
  assert.equal(res.blast.shipConfidenceScore, 94);
  assert.equal(res.state.seeded, false);
  assert.equal(res.contextProjectKey, 'OPS');
  assert.equal(res.twg.connectorConnected, false);
  assert.equal(writes().length, 0);
});

test('seeding creates four Jira issues and two Confluence pages, once', async () => {
  const first = await invoke('seedDemoDataCenter');
  assert.equal(first.createdJiraCount, 4);
  assert.equal(first.createdConfluenceCount, 2);
  assert.deepEqual(first.notes, []);
  assert.equal(first.state.seeded, true);
  assert.equal(first.state.projectKey, 'OPS');
  assert.ok(first.state.jiraIssues.every((i: any) => i.isLive && i.url.includes('/browse/OPS-')));
  assert.ok(first.state.confluenceRunbooks.every((r: any) => r.isLive && r.url.includes('/wiki/')));
  assert.equal(first.twgSync.mode, 'not_connected', 'no connector yet, and it says so');

  for (const issue of site.issues) {
    assert.equal(issue.fields.issuetype.name, 'Task', 'never picks a subtask type');
    assert.ok(issue.fields.labels.includes('racktwin'));
  }

  const second = await invoke('seedDemoDataCenter');
  assert.equal(second.createdJiraCount, 0);
  assert.equal(site.issues.length, 4, 'a second click creates nothing');
  assert.equal(site.pages.length, 2);
});

test('seeding survives a site with no Confluence', async () => {
  site.confluenceStatus = 404;
  const res = await invoke('seedDemoDataCenter');
  assert.equal(res.createdJiraCount, 4);
  assert.equal(res.createdConfluenceCount, 0);
  assert.equal(res.notes.length, 1);
  assert.match(res.notes[0], /Confluence/);
  assert.equal(res.state.seeded, true);
  assert.ok(res.state.confluenceRunbooks.length > 0, 'sample runbooks stay in place');
  assert.ok(res.state.confluenceRunbooks.every((r: any) => !r.isLive));
});

test('seeding reports every failure when Jira refuses writes', async () => {
  site.jiraWriteStatus = 403;
  const res = await invoke('seedDemoDataCenter');
  assert.equal(res.createdJiraCount, 0);
  assert.equal(res.notes.filter((n: string) => n.includes('403')).length, 4);
  assert.ok(res.state.jiraIssues.every((i: any) => !i.isLive), 'no sample issue is passed off as live');
});

test('fault injection persists and the what-if action does not', async () => {
  const whatIf: any = await checkRackBlastRadius({ componentId: 'crac-02' });
  assert.equal(whatIf.verdict, 'HOLD_DEPLOY');
  assert.equal(whatIf.shipConfidenceScore, 34);
  assert.equal((await invoke('getDashboardState')).blast.verdict, 'SHIP', 'what-if left no trace');

  const toggled = await invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'offline' });
  assert.equal(toggled.blast.shipConfidenceScore, 34);
  assert.equal((await invoke('getDashboardState')).blast.verdict, 'HOLD_DEPLOY');

  const reset = await invoke('resetFacility');
  assert.equal(reset.blast.shipConfidenceScore, 94);
});

test('unknown components and targets are refused with the valid ids', async () => {
  const blast: any = await checkRackBlastRadius({ componentId: 'CRAC-99' });
  assert.match(blast.error, /Unknown component/);
  assert.ok(blast.validComponentIds.includes('CRAC-02'));

  const hold: any = await createMaintenanceHold({ componentId: 'nope', reason: 'x' });
  assert.match(hold.error, /Unknown component/);
  assert.equal(site.issues.length, 0);

  const gate = await verifyDeploymentWindow({ targetRackOrZone: 'RACK-Z9', workloadName: 'job' });
  assert.equal(gate.verdict, 'HOLD_DEPLOY', 'the gate fails closed');
});

test('the gate accepts numbers sent as strings and defaults a missing draw', async () => {
  const asString = await verifyDeploymentWindow({
    targetRackOrZone: 'ZONE-A',
    workloadName: 'job',
    additionalPowerKw: '60',
  });
  assert.equal(asString.verdict, 'HOLD_DEPLOY');
  const defaulted = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'job' });
  assert.equal(defaulted.verdict, 'SHIP');
});

test('a hold creates one Jira issue, locks the gate, and release reopens it with a comment', async () => {
  const before = await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B4', workloadName: 'v4.2' });
  assert.notEqual(before.verdict, 'HOLD_DEPLOY');

  const created: any = await createMaintenanceHold({
    componentId: 'CRAC-02',
    reason: 'Pump seal replacement',
    context: { jira: { projectKey: 'OPS' } },
  });
  assert.equal(created.created, true);
  assert.equal(created.jiraIssueCreated, true);
  assert.equal(created.hold.issueKey, 'OPS-1');
  assert.deepEqual(created.hold.coveredRackIds.filter((id: string) => id.startsWith('RACK-B')).length, 4);

  const again: any = await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'again' });
  assert.equal(again.created, false);
  assert.equal(site.issues.length, 1, 'no duplicate hold issue');

  const locked = await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B4', workloadName: 'v4.2' });
  assert.equal(locked.verdict, 'HOLD_DEPLOY');
  assert.ok(locked.blockers.some((b: string) => b.includes('OPS-1')));

  const telemetry = await getFacilityTelemetry({ zone: 'zone-b' });
  assert.equal(telemetry.racks.length, 4);
  assert.ok(telemetry.racks.every((r) => r.heldBy === 'OPS-1'));

  const released: any = await releaseMaintenanceHold({ issueKey: 'ops-1' });
  assert.equal(released.released, true);
  assert.equal(released.jiraCommentAdded, true);
  assert.equal(site.comments[0].issueKey, 'OPS-1');

  const after = await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B4', workloadName: 'v4.2' });
  assert.notEqual(after.verdict, 'HOLD_DEPLOY');

  const missing: any = await releaseMaintenanceHold({ issueKey: 'OPS-1' });
  assert.equal(missing.released, false);
});

test('when Jira refuses the hold issue the gate still locks, and says why', async () => {
  site.jiraWriteStatus = 403;
  const created: any = await createMaintenanceHold({ componentId: 'PDU-B', reason: 'Breaker test' });
  assert.equal(created.created, true);
  assert.equal(created.jiraIssueCreated, false);
  assert.match(created.message, /403/);
  assert.match(created.hold.issueKey, /^LOCAL-HOLD-/);

  const gate = await verifyDeploymentWindow({ targetRackOrZone: 'ALL', workloadName: 'job' });
  assert.equal(gate.verdict, 'HOLD_DEPLOY');

  const released: any = await releaseMaintenanceHold({ issueKey: created.hold.issueKey });
  assert.equal(released.released, true);
  assert.equal(released.jiraCommentAdded, false);
  assert.equal(site.comments.length, 0, 'no comment is attempted on an issue that never existed');
});

test('the UI hold path matches the action path', async () => {
  await invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'offline' });
  const res = await invoke('createMaintenanceHold', { componentId: 'CRAC-02', reason: 'Seal' });
  assert.equal(res.jiraError, null);
  assert.equal(res.hold.isLive, true);
  assert.equal(res.blast.verdict, 'HOLD_DEPLOY');

  await invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'nominal' });
  const gate = await invoke('evaluateMcpGate', { targetRackOrZone: 'RACK-B1', workloadName: 'job' });
  assert.equal(gate.verdict, 'HOLD_DEPLOY', 'restoring the unit does not release the hold');

  const released = await invoke('releaseMaintenanceHold', { issueKey: res.hold.issueKey });
  assert.equal(released.released.issueKey, res.hold.issueKey);
  assert.equal(site.comments.length, 1);
});

test('connecting the Teamwork Graph connector ingests the advisories straight away', async () => {
  await onConnectionChange({ action: 'CREATED', connectionId: 'conn-1', name: 'Hall DCIM' });
  assert.equal(site.graphObjects.length, 1);
  assert.equal(site.graphObjects[0].connectionId, 'conn-1');
  const sent = site.graphObjects[0].objects;
  assert.ok(sent.length > 0);
  assert.ok(sent.every((o) => o.id && o.url.startsWith('https://')));

  const telemetry = await getFacilityTelemetry();
  assert.equal(telemetry.teamworkGraph.connectorConnected, true);
  assert.equal(telemetry.teamworkGraph.connectionName, 'Hall DCIM');
  assert.equal(telemetry.teamworkGraph.advisoriesIngested, sent.length);

  await invoke('resetFacility');
  assert.equal((await getFacilityTelemetry()).teamworkGraph.connectorConnected, true, 'a demo reset keeps the connection');
});

test('rejected graph objects are not reported as ingested', async () => {
  await onConnectionChange({ body: { action: 'CREATED', connectionId: 'conn-1', name: 'Hall DCIM' } });
  const all = site.graphObjects[0].objects.map((o) => o.id);
  site.graphRejectIds = [all[0]];

  const res = await invoke('syncTwgAdvisories');
  assert.equal(res.twgSync.mode, 'live');
  assert.equal(res.twgSync.syncedCount, all.length - 1);
  assert.equal(res.twgSync.rejectedCount, 1);
  const flagged = res.state.dcimAdvisories.filter((a: any) => a.syncedToTwg).map((a: any) => a.externalId);
  assert.ok(!flagged.includes(all[0]), 'the rejected advisory is not marked as in the graph');
  assert.equal(flagged.length, all.length - 1);
});

test('disconnecting stops ingestion and clears the ingested flags', async () => {
  await onConnectionChange({ action: 'CREATED', connectionId: 'conn-1', name: 'Hall DCIM' });
  await onConnectionChange({ action: 'DELETED', connectionId: 'conn-1' });
  const res = await invoke('syncTwgAdvisories');
  assert.equal(res.twgSync.mode, 'not_connected');
  assert.equal(res.twg.connectorConnected, false);
  assert.ok(res.state.dcimAdvisories.every((a: any) => !a.syncedToTwg));
  assert.equal(site.graphObjects.length, 1, 'nothing was sent after the disconnect');
});

test('the Teamwork Graph read API being down is reported, not hidden', async () => {
  site.graphReadOk = false;
  const res = await invoke('getDashboardState');
  assert.equal(res.twg.readApiReachable, false);
  assert.match(res.twg.message, /403/);
});

test('the Confluence macro gets its module key so the UI renders the compact card', async () => {
  const res = await invoke('getDashboardState', {}, { moduleKey: 'racktwin-runbook-widget' });
  assert.equal(res.moduleKey, 'racktwin-runbook-widget');
  assert.equal(res.contextProjectKey, null);
});

test('a tool called over MCP without user consent falls back to the app identity', async () => {
  await invoke('seedDemoDataCenter');
  site.issues.length = 0;
  site.requests.length = 0;
  site.jiraAsUserStatus = 401;
  const created: any = await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  assert.equal(created.jiraIssueCreated, true, 'the hold issue is still created');
  assert.equal(created.hold.issueKey, 'OPS-1');
  const post = site.requests.filter((r) => r.method === 'POST' && r.path === '/rest/api/3/issue');
  assert.deepEqual(post.map((r) => r.as), ['user', 'app']);

  // Releasing reopens the gate, so it is never done on the app's authority.
  const refused: any = await releaseMaintenanceHold({ issueKey: 'OPS-1' });
  assert.equal(refused.released, false);
  assert.match(refused.message, /not granted it access yet/, 'the reason given is consent, not rights');
  assert.equal((await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B1', workloadName: 'j' })).verdict, 'HOLD_DEPLOY');
});

test('a refusal from Jira is never retried as the app', async () => {
  site.jiraAsUserStatus = 403;
  const created: any = await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  assert.equal(created.jiraIssueCreated, false);
  assert.ok(site.requests.every((r) => r.as !== 'app'), 'the app identity was not used');
  assert.equal(site.issues.length, 0);
});

test('a project without a Labels field still gets its issues', async () => {
  site.labelsNotOnScreen = true;
  const res = await invoke('seedDemoDataCenter');
  assert.equal(res.createdJiraCount, 4);
  assert.deepEqual(res.notes, []);
  assert.ok(site.issues.every((i) => i.fields.labels === undefined));
});

test('seeding picks a project the user can create in and a shared Confluence space', async () => {
  const res = await invoke('seedDemoDataCenter', {}, { siteUrl: 'https://fake.atlassian.net' });
  assert.equal(res.state.projectKey, 'OPS', 'not the read-only project listed first');
  assert.ok(site.pages.every((p) => p.spaceId === '9001'), 'not the personal space listed first');
  assert.ok(
    res.state.confluenceRunbooks.every((r: any) => r.url.startsWith('https://fake.atlassian.net/wiki/spaces/'))
  );
});

test('a Teamwork Graph error inside a 200 response is not reported as reachable', async () => {
  site.graphReadError = 'DataFetchingException';
  const res = await invoke('getDashboardState');
  assert.equal(res.twg.readApiReachable, false);
  assert.match(res.twg.message, /DataFetchingException/);
});

test('each graph sync outranks the last so updated links are kept', async () => {
  await onConnectionChange({ action: 'CREATED', connectionId: 'conn-1', name: 'Hall DCIM' });
  await new Promise((r) => setTimeout(r, 5));
  await invoke('seedDemoDataCenter');
  const [first, second] = site.graphObjects.map((g) => g.objects[0]);
  assert.ok(second.updateSequenceNumber > first.updateSequenceNumber);
  assert.match(second.url, /\/browse\/OPS-/, 'after seeding the advisory links to its Jira issue');
});

const onIssue = (key: string) => ({ ...CONTEXT, moduleKey: 'racktwin-issue-impact', extension: { issue: { key } } });

test('the issue panel shows what a maintenance issue would do to the hall', async () => {
  const seeded = await invoke('seedDemoDataCenter');
  const maintenance = seeded.state.jiraIssues.find((i: any) => i.summary.startsWith('CRAC-02'));
  const impact = await invoke('getIssueImpact', {}, onIssue(maintenance.key));
  assert.equal(impact.kind, 'what-if');
  assert.equal(impact.primaryComponentId, 'CRAC-02');
  assert.equal(impact.verdict, 'HOLD_DEPLOY');
  assert.equal(impact.score, 34);
  assert.equal(impact.currentScore, 94);
  assert.equal(impact.racks.length, 4);
  assert.equal(Math.min(...impact.racks.map((r: any) => r.throttleEtaMinutes)), 7);
  assert.equal((await invoke('getDashboardState')).blast.verdict, 'SHIP', 'looking at an issue changes nothing');
});

test('the issue panel gates a release issue and follows the hall', async () => {
  const seeded = await invoke('seedDemoDataCenter');
  const release = seeded.state.jiraIssues.find((i: any) => i.issueType === 'release');
  const before = await invoke('getIssueImpact', {}, onIssue(release.key));
  assert.equal(before.kind, 'release');
  assert.notEqual(before.verdict, 'HOLD_DEPLOY');

  await invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'offline' });
  const after = await invoke('getIssueImpact', {}, onIssue(release.key));
  assert.equal(after.verdict, 'HOLD_DEPLOY');
  assert.ok(after.findings.length > 0);
});

test('the issue panel recognises a hold issue and an issue RackTwin did not create', async () => {
  const created: any = await createMaintenanceHold({ componentId: 'PDU-B', reason: 'Breaker test' });
  const hold = await invoke('getIssueImpact', {}, onIssue(created.hold.issueKey));
  assert.equal(hold.kind, 'hold');
  assert.equal(hold.hold.issueKey, created.hold.issueKey);

  site.issues.push({ key: 'OPS-77', fields: { summary: 'Replace filter on crac-01 next week' } });
  const foreign = await invoke('getIssueImpact', {}, onIssue('OPS-77'));
  assert.equal(foreign.kind, 'what-if');
  assert.equal(foreign.primaryComponentId, 'CRAC-01');

  site.issues.push({ key: 'OPS-78', fields: { summary: 'Update the onboarding docs' } });
  assert.equal((await invoke('getIssueImpact', {}, onIssue('OPS-78'))).kind, 'none');
  assert.equal((await invoke('getIssueImpact', {}, onIssue('OPS-404'))).kind, 'none', 'an unreadable issue is not guessed at');
});

const callGate = async (token: string | null, body: unknown, method = 'POST') => {
  const res = await pipelineGate({
    method,
    headers: token ? { authorization: [`Bearer ${token}`] } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.statusCode, data: JSON.parse(res.body) };
};

test('the pipeline gate is closed until a token is issued, and never leaks one', async () => {
  const off = await callGate('anything', { targetRackOrZone: 'ZONE-A' });
  assert.equal(off.status, 403);
  assert.equal(off.data.safeToDeploy, false);
  assert.equal((await invoke('getPipelineGate')).enabled, false);

  const issued = await invoke('enablePipelineGate');
  assert.match(issued.token, /^rt_[0-9a-f]{48}$/);
  assert.match(issued.url, /racktwin-pipeline-gate/);
  const status = await invoke('getPipelineGate');
  assert.equal(status.enabled, true);
  assert.equal(status.token, undefined, 'the token is shown once, at creation');
  assert.ok(!JSON.stringify([...site.kv.values()]).includes(issued.token), 'only a hash is stored');
});

test('the pipeline gate gives a CI job the same verdict as everyone else', async () => {
  const { token } = await invoke('enablePipelineGate');
  const body = { targetRackOrZone: 'RACK-B4', workloadName: 'LLM-Cluster-v4.2', additionalPowerKw: 12 };

  assert.equal((await callGate(null, body)).status, 401);
  assert.equal((await callGate('rt_wrong', body)).status, 401);
  assert.equal((await callGate(token, body, 'GET')).status, 405);
  assert.equal((await callGate(token, 'not json')).status, 400);
  assert.equal((await callGate(token, {})).status, 400);
  for (const bad of [await callGate(null, body), await callGate(token, {})]) {
    assert.equal(bad.data.safeToDeploy, false, 'every refusal reads as do not deploy');
  }

  const ok = await callGate(token, body);
  assert.equal(ok.status, 200);
  const direct = await verifyDeploymentWindow(body);
  assert.equal(ok.data.verdict, direct.verdict);
  assert.equal(ok.data.shipConfidenceScore, direct.shipConfidenceScore);

  await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  const held = await callGate(token, body);
  assert.equal(held.data.verdict, 'HOLD_DEPLOY');
  assert.equal(held.data.safeToDeploy, false);
  assert.equal(held.data.activeHolds[0].issueKey, 'OPS-1');

  const unknown = await callGate(token, { targetRackOrZone: 'RACK-Z9' });
  assert.equal(unknown.data.verdict, 'HOLD_DEPLOY', 'an unknown target fails closed');
});

test('rotating or revoking the pipeline token shuts out the old one', async () => {
  const first = await invoke('enablePipelineGate');
  const second = await invoke('enablePipelineGate');
  const body = { targetRackOrZone: 'ZONE-A' };
  assert.equal((await callGate(first.token, body)).status, 401);
  assert.equal((await callGate(second.token, body)).status, 200);
  await invoke('disablePipelineGate');
  assert.equal((await callGate(second.token, body)).status, 403);
});

test('only a Jira administrator can issue or revoke the pipeline token', async () => {
  site.userIsAdmin = false;
  assert.equal((await invoke('getPipelineGate')).canManage, false);
  await assert.rejects(invoke('enablePipelineGate'), /administrator/);
  assert.equal(site.kv.size, 0, 'nothing was stored');

  site.userIsAdmin = true;
  const { token } = await invoke('enablePipelineGate');
  site.userIsAdmin = false;
  await assert.rejects(invoke('disablePipelineGate'), /administrator/);
  assert.equal((await callGate(token, { targetRackOrZone: 'ZONE-A' })).status, 200, 'the token still works');

  site.jiraAsUserStatus = 403;
  site.userIsAdmin = true;
  await assert.rejects(invoke('enablePipelineGate'), /administrator/, 'the admin check never borrows the app identity');
});

test('a maintenance issue can become the hold itself, and release restores it', async () => {
  const seeded = await invoke('seedDemoDataCenter');
  const maintenance = seeded.state.jiraIssues.find((i: any) => i.summary.startsWith('CRAC-02'));
  const ctx = onIssue(maintenance.key);

  const held = await invoke('placeHoldFromIssue', { componentId: 'crac-02' }, ctx);
  assert.equal(held.kind, 'hold');
  assert.equal(held.hold.issueKey, maintenance.key);
  assert.match(held.hold.issueUrl, new RegExp(`/browse/${maintenance.key}$`));
  assert.equal(site.issues.length, 4, 'no second issue was created');
  assert.equal(site.comments.at(-1)?.issueKey, maintenance.key);
  assert.equal((await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B2', workloadName: 'job' })).verdict, 'HOLD_DEPLOY');
  await assert.rejects(invoke('placeHoldFromIssue', { componentId: 'CRAC-02' }, onIssue('OPS-2')), /already held/);
  await assert.rejects(invoke('placeHoldFromIssue', { componentId: 'CRAC-77' }, ctx), /does not name/);

  const released = await invoke('releaseHoldFromIssue', {}, ctx);
  assert.equal(released.kind, 'what-if', 'the issue is a maintenance issue again');
  assert.equal(site.comments.length, 2);
  const state = (await invoke('getDashboardState')).state;
  const kept = state.jiraIssues.find((i: any) => i.key === maintenance.key);
  assert.equal(kept.issueType, 'maintenance');
  assert.equal(kept.status, maintenance.status, 'its own status was not overwritten');
  assert.equal(state.activeHolds.length, 0);
});

test('changing the hall needs project admin rights, from any module', async () => {
  await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  site.userIsAdmin = false;
  site.userIsProjectAdmin = false;
  const viewer = onIssue('OPS-1');

  assert.equal((await invoke('getDashboardState')).canOperate, false);
  await assert.rejects(invoke('resetFacility', {}, viewer), /Jira admin/, 'unseeded: Jira admin only');
  site.userIsAdmin = true;
  await invoke('seedDemoDataCenter');
  site.userIsAdmin = false;
  for (const [fn, payload] of [
    ['resetFacility', {}],
    ['applyPresetScenario', { presetId: 'nominal' }],
    ['toggleComponentState', { componentId: 'CRAC-02', status: 'nominal' }],
    ['seedDemoDataCenter', {}],
    ['syncTwgAdvisories', {}],
  ] as const) {
    await assert.rejects(invoke(fn, payload, viewer), /project admin/, fn);
  }
  assert.equal((await invoke('getDashboardState')).state.activeHolds.length, 1, 'the hold is still there');

  // An admin of some other project, viewing RackTwin from that project, has no say over this hall.
  site.userIsProjectAdmin = true;
  site.userAdminOnlyOf = 'SANDBOX';
  const elsewhere = { ...CONTEXT, extension: { project: { key: 'SANDBOX' } } };
  await assert.rejects(invoke('resetFacility', {}, elsewhere), /project admin rights in OPS/);
  assert.equal((await invoke('getDashboardState', {}, elsewhere)).canOperate, false);
  assert.equal((await invoke('getDashboardState')).state.activeHolds.length, 1);
  site.userAdminOnlyOf = null;

  await assert.rejects(invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'fine' }), /Unknown/);
  assert.equal((await invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'offline' })).blast.verdict, 'HOLD_DEPLOY');
});

test('releasing a hold needs edit rights on its issue', async () => {
  await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  site.userIsAdmin = false;
  site.userCanEditIssues = false;
  await assert.rejects(invoke('releaseMaintenanceHold', { issueKey: 'OPS-1' }), /not allowed/);
  await assert.rejects(invoke('releaseHoldFromIssue', {}, onIssue('OPS-1')), /not allowed/);
  assert.equal(((await releaseMaintenanceHold({ issueKey: 'OPS-1' })) as any).released, false);
  assert.equal(site.comments.length, 0);

  site.userCanEditIssues = true;
  assert.equal((await invoke('releaseMaintenanceHold', { issueKey: 'OPS-1' })).released.issueKey, 'OPS-1');
});

test('a hold placed while seeding is running is not overwritten', async () => {
  site.beforeNextIssue = async () => {
    // Another caller (Rovo, say) places a hold and injects a fault mid-seed.
    site.beforeNextIssue = null;
    await createMaintenanceHold({ componentId: 'PDU-B', reason: 'Breaker test' });
    await invoke('toggleComponentState', { componentId: 'CRAC-01', status: 'degraded' });
  };
  const res = await invoke('seedDemoDataCenter');
  assert.equal(res.createdJiraCount, 4);
  assert.equal(res.state.activeHolds.length, 1, 'the hold survived the seed');
  assert.equal(res.state.activeHolds[0].componentId, 'PDU-B');
  assert.equal(res.state.coolingUnits.find((c: any) => c.id === 'CRAC-01').status, 'degraded');
  assert.ok(res.state.jiraIssues.some((i: any) => i.issueType === 'hold'));
  assert.equal(res.state.jiraIssues.filter((i: any) => i.isLive && i.issueType !== 'hold').length, 4);
});

test('two holds created at the same moment both survive', async () => {
  site.beforeNextIssue = async () => {
    await createMaintenanceHold({ componentId: 'PDU-B', reason: 'Breaker test' });
  };
  await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  const state = (await invoke('getDashboardState')).state;
  assert.deepEqual(state.activeHolds.map((h: any) => h.componentId).sort(), ['CRAC-02', 'PDU-B']);
});

test('the UI hold path refuses unknown components and does not duplicate a hold', async () => {
  await assert.rejects(invoke('createMaintenanceHold', { componentId: 'CRAC-99', reason: 'x' }), /Unknown component/);
  await invoke('createMaintenanceHold', { componentId: 'CRAC-02', reason: 'Seal' });
  const again = await invoke('createMaintenanceHold', { componentId: 'CRAC-02', reason: 'Seal' });
  assert.equal(again.alreadyHeld, true);
  assert.equal(site.issues.length, 1);
  assert.equal(again.state.activeHolds.length, 1);
});

test('an unrelated hold or fault does not colour the issue panel for other work', async () => {
  await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  site.issues.push({ key: 'OPS-50', fields: { summary: 'Replace filter on CRAC-03' } });
  const withHold = await invoke('getIssueImpact', {}, onIssue('OPS-50'));
  assert.equal(withHold.kind, 'what-if');
  assert.ok(!withHold.findings.join(' ').includes('OPS-1'), 'the other hold is not listed as a finding');

  await invoke('toggleComponentState', { componentId: 'CRAC-02', status: 'offline' });
  site.issues.push({ key: 'OPS-51', fields: { summary: 'Label the cabinet doors on RACK-A1' } });
  const other = await invoke('getIssueImpact', {}, onIssue('OPS-51'));
  assert.ok(other.racks.every((r: any) => r.rackId.startsWith('RACK-A')), 'Zone B racks already hurt are not blamed on this work');
});

test('issue text is classified by what it names, not by its verbs', async () => {
  const add = (key: string, summary: string, labels: string[] = []) => site.issues.push({ key, fields: { summary, labels } });
  add('OPS-60', 'Do not deploy to Zone B while CRAC-02 seal is replaced');
  add('OPS-61', 'Deploy inference v9 to rack b4');
  add('OPS-62', 'Capacity bump on RACK-A1', ['Release']);
  add('OPS-63', 'We moved the cold zone a week ago');
  const kind = async (key: string) => invoke('getIssueImpact', {}, onIssue(key));
  const sixty = await kind('OPS-60');
  assert.equal(sixty.kind, 'what-if');
  assert.equal(sixty.primaryComponentId, 'CRAC-02');
  assert.equal(sixty.verdict, 'HOLD_DEPLOY');
  const sixtyOne = await kind('OPS-61');
  assert.equal(sixtyOne.kind, 'release');
  assert.deepEqual(sixtyOne.componentIds, ['RACK-B4']);
  assert.equal((await kind('OPS-62')).kind, 'release');
  assert.equal((await kind('OPS-63')).kind, 'none');
});

test('a power draw that is not a number is refused, not read as zero', async () => {
  const { token } = await invoke('enablePipelineGate');
  for (const bad of [null, '', false, 'lots', -5]) {
    const res = await callGate(token, { targetRackOrZone: 'ZONE-A', additionalPowerKw: bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.data.safeToDeploy, false);
  }
  assert.equal((await callGate(token, { targetRackOrZone: 'ZONE-A', additionalPowerKw: '60' })).data.verdict, 'HOLD_DEPLOY');
  const viaTool = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'j', additionalPowerKw: null as any });
  assert.equal(viaTool.additionalPowerKw, 12, 'the tool falls back to the default, not to 0');
});

test('a hold placed from an issue RackTwin did not create keeps that issue\'s real title', async () => {
  site.issues.push({ key: 'OPS-90', fields: { summary: 'Replace filter on CRAC-01 next week' } });
  const ctx = onIssue('OPS-90');
  const held = await invoke('placeHoldFromIssue', { componentId: 'CRAC-01' }, ctx);
  assert.equal(held.kind, 'hold');
  const tracked = (await invoke('getDashboardState')).state.jiraIssues.find((i: any) => i.key === 'OPS-90');
  assert.equal(tracked.summary, 'Replace filter on CRAC-01 next week');
  assert.equal(tracked.issueType, 'maintenance');

  const released = await invoke('releaseHoldFromIssue', {}, ctx);
  assert.equal(released.kind, 'what-if');
  assert.equal(released.primaryComponentId, 'CRAC-01');
});

test('a job that would still be running when planned maintenance starts is blocked', async () => {
  const seeded = await invoke('seedDemoDataCenter');
  const maintenance = seeded.state.jiraIssues.find((i: any) => i.summary.startsWith('CRAC-02'));
  assert.equal(seeded.state.maintenanceWindows[0].issueKey, maintenance.key, 'the window points at the live issue');
  const ask = (hours?: number | string) =>
    verifyDeploymentWindow({ targetRackOrZone: 'ZONE-B', workloadName: 'train', expectedRuntimeHours: hours });

  const now = await ask();
  assert.notEqual(now.verdict, 'HOLD_DEPLOY');
  assert.deepEqual(now.plannedMaintenance, []);

  const short = await ask(4);
  assert.equal(short.verdict, now.verdict, 'a 4 hour job finishes before the repair starts');
  assert.equal(short.expectedRuntimeHours, 4);

  const long = await ask('8');
  assert.equal(long.verdict, 'HOLD_DEPLOY');
  assert.equal(long.safeToDeploy, false);
  assert.equal(long.plannedMaintenance[0].componentId, 'CRAC-02');
  assert.match(long.blockers.at(-1)!, new RegExp(`Planned maintenance on CRAC-02 \\(${maintenance.key}\\) starts in 6 h`));

  const zoneA = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'serve', expectedRuntimeHours: 8 });
  assert.notEqual(zoneA.verdict, 'HOLD_DEPLOY', 'Zone A is not cooled by CRAC-02 alone');

  const { token } = await invoke('enablePipelineGate');
  const viaPipeline = await callGate(token, { targetRackOrZone: 'ZONE-B', expectedRuntimeHours: 8 });
  assert.equal(viaPipeline.data.verdict, 'HOLD_DEPLOY');
  assert.equal(viaPipeline.data.plannedMaintenance.length, 1);
  assert.equal((await callGate(token, { targetRackOrZone: 'ZONE-B', expectedRuntimeHours: 'soon' })).status, 400);

  const reset = await invoke('resetFacility');
  assert.equal(reset.state.maintenanceWindows[0].issueKey, maintenance.key, 'reset keeps the link');
});

test('before seeding, an admin of just any project cannot take over the hall', async () => {
  site.userIsAdmin = false;
  site.userIsProjectAdmin = true;
  site.userAdminOnlyOf = 'SANDBOX';
  const ctx = { ...CONTEXT, extension: { project: { key: 'SANDBOX' } } };
  assert.equal((await invoke('getDashboardState', {}, ctx)).canOperate, false);
  await assert.rejects(invoke('seedDemoDataCenter', {}, ctx), /Jira admin/);
  await assert.rejects(invoke('resetFacility', {}, ctx), /Jira admin/);
  assert.equal(site.issues.length, 0);

  const local: any = (site.jiraWriteStatus = 403, await createMaintenanceHold({ componentId: 'PDU-B', reason: 'x' }));
  const refused: any = await releaseMaintenanceHold({ issueKey: local.hold.issueKey });
  assert.equal(refused.released, false, 'a local hold is not released by an unrelated project admin');
});

test('a hold cannot be swapped for a narrower one through its own issue', async () => {
  const seeded = await invoke('seedDemoDataCenter');
  const maintenance = seeded.state.jiraIssues.find((i: any) => i.summary.startsWith('CRAC-02'));
  const ctx = onIssue(maintenance.key);
  await invoke('placeHoldFromIssue', { componentId: 'CRAC-02' }, ctx);
  await assert.rejects(invoke('placeHoldFromIssue', { componentId: 'RACK-B4' }, ctx), /already an active hold/);

  const created: any = await createMaintenanceHold({ componentId: 'PDU-B', reason: 'Breaker test' });
  await assert.rejects(invoke('placeHoldFromIssue', { componentId: 'RACK-A1' }, onIssue(created.hold.issueKey)), /already an active hold/);

  const holds = (await invoke('getDashboardState')).state.activeHolds;
  assert.deepEqual(holds.map((h: any) => h.componentId).sort(), ['CRAC-02', 'PDU-B']);
  assert.equal((await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B1', workloadName: 'j' })).verdict, 'HOLD_DEPLOY');
});

test('the app identity is never used outside the seeded project, for comments, or to read issues', async () => {
  site.jiraAsUserStatus = 401;
  const unseeded: any = await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'x', projectKey: 'OPS' });
  assert.equal(unseeded.jiraIssueCreated, false, 'no seeded project yet, so no app-created issue');
  site.issues.push({ key: 'OPS-70', fields: { summary: 'Replace filter on CRAC-01' } });
  assert.equal((await invoke('getIssueImpact', {}, onIssue('OPS-70'))).kind, 'none');
  assert.ok(
    site.requests.filter((r) => r.as === 'app').every((r) => r.method === 'GET' && !r.path.includes('/issue/OPS-')),
    'only site metadata was read as the app'
  );
});

test('maintenance that is under way counts even when no runtime is given', async () => {
  const state = (await invoke('getDashboardState')).state;
  const hour = 3_600_000;
  const at = (h: number) => new Date(Date.now() + h * hour).toISOString();
  site.kv.set('racktwin:facility:v2', {
    ...state,
    maintenanceWindows: [
      { id: 'a', componentId: 'CRAC-02', startsAt: at(-1), endsAt: at(3), issueKey: 'DC-101', summary: 'seal' },
      { id: 'b', componentId: 'CRAC-2', startsAt: at(-1), endsAt: at(3), summary: 'typo' },
      { id: 'c', componentId: 'PDU-B', startsAt: 'soon', endsAt: 'later', summary: 'undated' },
      { id: 'd', componentId: 'PDU-A', startsAt: at(-9), endsAt: at(-5), summary: 'finished' },
    ],
  });
  const now = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-B', workloadName: 'train' });
  assert.equal(now.verdict, 'HOLD_DEPLOY');
  assert.ok(now.blockers.some((b) => /CRAC-02 \(DC-101\) is under way/.test(b)));
  assert.ok(now.cautions.some((c) => /CRAC-2 is under way. RackTwin does not know/.test(c)));
  assert.ok(now.cautions.some((c) => /PDU-B has no readable dates/.test(c)));
  assert.ok(![...now.blockers, ...now.cautions].some((t) => t.includes('PDU-A')), 'a finished window is ignored');

  const zoneA = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'serve' });
  assert.equal(zoneA.verdict, 'CAUTION', 'windows that cannot be checked are never a clean SHIP');
  assert.equal(zoneA.safeToDeploy, false);
});

test('a tool input that is present but not a number is refused, not guessed', async () => {
  for (const bad of ['200 kW', '-5', 'lots']) {
    const res = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'j', additionalPowerKw: bad });
    assert.equal(res.verdict, 'HOLD_DEPLOY', bad);
    assert.equal(res.safeToDeploy, false);
    assert.match(res.blockers[0], /additionalPowerKw/);
  }
  const runtime = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'j', expectedRuntimeHours: '48h' });
  assert.equal(runtime.verdict, 'HOLD_DEPLOY');
  assert.match(runtime.blockers[0], /expectedRuntimeHours/);
});

test('a release across several racks is one question with the whole load', async () => {
  const list = await verifyDeploymentWindow({ targetRackOrZone: 'rack-b3, rack-b4', workloadName: 'r', additionalPowerKw: 60 });
  const single = await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B3', workloadName: 'r', additionalPowerKw: 60 });
  assert.equal(list.verdict, single.verdict, 'the same 60 kW lands on the hall either way');
  assert.equal(list.affectedRacks.length, 2);
  assert.equal(list.margins!.failoverBusSpareKw, single.margins!.failoverBusSpareKw);
  const typo = await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B3,RACK-Z9', workloadName: 'r' });
  assert.equal(typo.verdict, 'HOLD_DEPLOY', 'one unknown rack in a list fails closed');

  site.issues.push({ key: 'OPS-80', fields: { summary: 'Deploy model v9 to RACK-B3 and RACK-B4' } });
  const panel = await invoke('getIssueImpact', {}, onIssue('OPS-80'));
  assert.equal(panel.kind, 'release');
  assert.deepEqual(panel.racks.map((r: any) => r.rackId), ['RACK-B3', 'RACK-B4']);
});

test('a save of the hall from a stale copy cannot drop a hold', async () => {
  // A slow writer loads the hall, a hold is placed, then the slow writer saves its old copy.
  const { loadFacilityState, saveFacilityState } = await import('../src/storage');
  const stale = await loadFacilityState();
  await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  await createMaintenanceHold({ componentId: 'PDU-B', reason: 'Breaker' });
  await createMaintenanceHold({ componentId: 'CRAC-01', reason: 'Filter' });
  await saveFacilityState({ ...stale, seeded: true });

  const after = await loadFacilityState();
  assert.equal(after.activeHolds.length, 3, 'all three holds survive, across query pages');
  assert.equal((await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B1', workloadName: 'j' })).verdict, 'HOLD_DEPLOY');

  await releaseMaintenanceHold({ issueKey: 'OPS-2' });
  await saveFacilityState(after);
  assert.deepEqual((await loadFacilityState()).activeHolds.map((h) => h.issueKey).sort(), ['OPS-1', 'OPS-3'], 'and a stale save cannot bring a released hold back');

  await invoke('resetFacility');
  assert.equal((await loadFacilityState()).activeHolds.length, 0);
});

test('holds saved inside the hall state by an older version are carried over', async () => {
  const { loadFacilityState } = await import('../src/storage');
  const state = await loadFacilityState();
  site.kv.set('racktwin:facility:v2', {
    ...state,
    activeHolds: [{ id: 'h', issueKey: 'OLD-1', issueUrl: '', componentId: 'CRAC-02', coveredRackIds: ['RACK-B1'], reason: 'legacy', createdAt: '2026-01-01T00:00:00.000Z', isLive: false }],
  });
  assert.equal((await loadFacilityState()).activeHolds[0].issueKey, 'OLD-1');
  await invoke('toggleComponentState', { componentId: 'PDU-A', status: 'degraded' });
  assert.equal((await loadFacilityState()).activeHolds.length, 1, 'still there after the next save');
});

test('the planned window is fixed at first load, so it can actually arrive', async () => {
  const { loadFacilityState } = await import('../src/storage');
  const first = (await loadFacilityState()).maintenanceWindows![0].startsAt;
  await new Promise((r) => setTimeout(r, 15));
  assert.equal((await loadFacilityState()).maintenanceWindows![0].startsAt, first);
});

test('placing a hold from an issue needs edit rights on that issue', async () => {
  site.issues.push({ key: 'OPS-40', fields: { summary: 'PDU-A inspection' } });
  site.userIsAdmin = false;
  site.userCanEditIssues = false;
  await assert.rejects(invoke('placeHoldFromIssue', { componentId: 'PDU-A' }, onIssue('OPS-40')), /edit rights/);
  assert.equal((await invoke('getDashboardState')).state.activeHolds.length, 0, 'a viewer cannot lock the hall');

  site.userCanEditIssues = true;
  // Forge supplies the caller's account id through the runtime payload, not the client.
  const held = await (handler as any)(
    { call: { functionKey: 'placeHoldFromIssue', payload: { componentId: 'PDU-A' } }, context: onIssue('OPS-40') },
    { principal: { accountId: 'acct-7' } }
  );
});

test('the store itself refuses a second hold under the same issue key', async () => {
  const { saveHold, loadFacilityState } = await import('../src/storage');
  const hold = { id: 'h1', issueKey: 'OPS-12', issueUrl: '', componentId: 'CRAC-02', coveredRackIds: ['RACK-B1'], reason: 'a', createdAt: '2026-01-01T00:00:00.000Z', isLive: true };
  await saveHold(hold);
  await assert.rejects(saveHold({ ...hold, id: 'h2', componentId: 'PDU-B' }), /already an active hold/);
  assert.equal((await loadFacilityState()).activeHolds[0].componentId, 'CRAC-02', 'the first hold is intact');
});

test('a released legacy hold cannot come back on a later load', async () => {
  const { loadFacilityState, deleteHold } = await import('../src/storage');
  const state = await loadFacilityState();
  site.kv.set('racktwin:facility:v2', {
    ...state,
    activeHolds: [{ id: 'h', issueKey: 'OLD-1', issueUrl: '', componentId: 'CRAC-02', coveredRackIds: ['RACK-B1'], reason: 'legacy', createdAt: '2026-01-01T00:00:00.000Z', isLive: false }],
  });
  assert.equal((await loadFacilityState()).activeHolds.length, 1);
  await deleteHold('OLD-1');
  assert.equal((await loadFacilityState()).activeHolds.length, 0, 'the migration ran once, not on every load');
});

test('seeding again from another project does not hand the hall over', async () => {
  site.projects.push('OTHER');
  site.jiraWriteStatus = 403; // first seed creates no live Jira issues, but still records the project
  await invoke('seedDemoDataCenter');
  assert.equal((await invoke('getDashboardState')).state.projectKey, 'OPS');
  site.jiraWriteStatus = 0;
  const again = await invoke('seedDemoDataCenter', {}, { ...CONTEXT, extension: { project: { key: 'OTHER' } } });
  assert.equal(again.state.projectKey, 'OPS');
  assert.ok(site.issues.every((i) => i.key.startsWith('OPS-')));
});

test('a zone left short of cooling blocks the gate and shows on the issue panel', async () => {
  await invoke('toggleComponentState', { componentId: 'CRAC-03', status: 'offline' });
  const gate = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-B', workloadName: 'train', additionalPowerKw: 12 });
  assert.equal(gate.verdict, 'HOLD_DEPLOY');
  assert.ok(gate.blockers.some((b) => /ZONE-B would have 13 kW of heat with no cooling path/.test(b)));
  const zoneA = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'serve' });
  assert.ok(!zoneA.blockers.some((b) => b.includes('ZONE-B would have')), 'only the target zone counts');

  await invoke('resetFacility');
  site.issues.push({ key: 'OPS-41', fields: { summary: 'Repair CRAC-03 fan tray' } });
  const panel = await invoke('getIssueImpact', {}, onIssue('OPS-41'));
  assert.notEqual(panel.verdict, null, 'a 1 kW cooling shortfall is not reported as harmless');
  assert.ok(panel.findings.some((f: string) => /short 1 kW/.test(f)));
});

test('a runtime longer than the gate can answer for is refused, not shortened', async () => {
  const tool = await verifyDeploymentWindow({ targetRackOrZone: 'ZONE-A', workloadName: 'j', expectedRuntimeHours: 2000 });
  assert.equal(tool.verdict, 'HOLD_DEPLOY');
  assert.match(tool.blockers[0], /0 to 720/);
  const { token } = await invoke('enablePipelineGate');
  assert.equal((await callGate(token, { targetRackOrZone: 'ZONE-A', expectedRuntimeHours: 2000 })).status, 400);
  assert.equal((await callGate(token, { targetRackOrZone: 'ZONE-A', expectedRuntimeHours: 720 })).status, 200);
});

test('a Jira admin can still recover when the issue or the project is gone', async () => {
  const created: any = await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
  site.issues.length = 0; // the hold issue was deleted in Jira
  site.userCanEditIssues = false;
  const released: any = await releaseMaintenanceHold({ issueKey: created.hold.issueKey });
  assert.equal(released.released, true, 'a Jira admin releases a hold whose issue no longer exists');
  assert.equal(released.jiraCommentAdded, false);
});

test('the issue panel says when the component is already held elsewhere', async () => {
  await createMaintenanceHold({ componentId: 'CRAC-01', reason: 'Filter' });
  site.issues.push({ key: 'OPS-42', fields: { summary: 'Recalibrate CRAC-01 sensors' } });
  const panel = await invoke('getIssueImpact', {}, onIssue('OPS-42'));
  assert.equal(panel.kind, 'what-if');
  assert.equal(panel.heldBy, 'OPS-1');
});

test('a hold that was placed is reported as placed even if the follow-up save fails', async () => {
  const { kvs } = await import('./fakes/kvs');
  await invoke('getDashboardState'); // the hall record exists before storage starts failing
  const realSet = kvs.set;
  // Fail every write of the hall record, but let the hold key through.
  (kvs as any).set = async (key: string, value: unknown, options?: any) => {
    if (key === 'racktwin:facility:v2') throw new Error('storage unavailable');
    return realSet(key, value, options);
  };
  try {
    const created: any = await createMaintenanceHold({ componentId: 'CRAC-02', reason: 'Seal' });
    assert.equal(created.created, true, 'the caller hears the truth: the hold exists');
    assert.equal((await verifyDeploymentWindow({ targetRackOrZone: 'RACK-B1', workloadName: 'j' })).verdict, 'HOLD_DEPLOY');
    const released: any = await releaseMaintenanceHold({ issueKey: created.hold.issueKey });
    assert.equal(released.released, true);
  } finally {
    (kvs as any).set = realSet;
  }
});

test('a seed that creates nothing does not give the hall to a project', async () => {
  site.jiraWriteStatus = 403;
  site.confluenceStatus = 404;
  const res = await invoke('seedDemoDataCenter');
  assert.equal(res.createdJiraCount + res.createdConfluenceCount, 0);
  assert.equal(res.state.projectKey, undefined);
  assert.equal(res.state.seeded, false);
});

test('the gate console in the UI applies the same input rules as the tool', async () => {
  const res = await invoke('evaluateMcpGate', { targetRackOrZone: 'ZONE-A', workloadName: 'j', expectedRuntimeHours: 1000 });
  assert.equal(res.verdict, 'HOLD_DEPLOY');
  assert.match(res.blockers[0], /0 to 720/);
  const ok = await invoke('evaluateMcpGate', { targetRackOrZone: 'ZONE-A', workloadName: 'j', additionalPowerKw: 12, expectedRuntimeHours: 0 });
  assert.equal(ok.verdict, 'SHIP');
});
