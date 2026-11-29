import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialFacilityState } from '../src/topology';
import { toGraphObject } from '../src/twgConnector';

const state = { ...createInitialFacilityState(), siteUrl: 'https://example.atlassian.net' };

test('every advisory maps to a complete Teamwork Graph object', () => {
  for (const advisory of state.dcimAdvisories) {
    const obj = toGraphObject(advisory, state) as Record<string, unknown>;
    for (const field of [
      'schemaVersion', 'id', 'updateSequenceNumber', 'displayName', 'description', 'url',
      'createdAt', 'lastUpdatedAt', 'permissions',
    ]) {
      assert.ok(obj[field] !== undefined && obj[field] !== '', `${advisory.externalId} lacks ${field}`);
    }
    assert.equal(obj.id, advisory.externalId);
    assert.ok(Number.isInteger(obj.updateSequenceNumber));
    assert.match(String(obj.url), /^https:\/\//);
    assert.ok(advisory.objectType in obj, 'type-specific block uses the object type as its key');
  }
});

test('work items carry status and subtype; documents carry type and content', () => {
  const workItem = toGraphObject(state.dcimAdvisories[0], state) as any;
  assert.equal(workItem['atlassian:work-item'].status, 'Open');
  assert.equal(workItem['atlassian:work-item'].subtype, 'INCIDENT', 'critical advisory');

  const doc = toGraphObject(state.dcimAdvisories[1], state) as any;
  assert.equal(doc['atlassian:document'].type.mimeType, 'text/plain');
  assert.equal(doc['atlassian:document'].content.mimeType, 'text/plain');
  assert.equal(doc['atlassian:document'].content.mimeType, 'text/plain');
  assert.ok(doc['atlassian:document'].content.text.length > 0);
});

test('graph objects are visible to the workspace and contain no personal data fields', () => {
  for (const advisory of state.dcimAdvisories) {
    const obj = toGraphObject(advisory, state) as any;
    assert.deepEqual(obj.permissions, [
      { accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] },
    ]);
    for (const personal of ['createdBy', 'lastUpdatedBy', 'owners']) {
      assert.equal(obj[personal], undefined);
    }
    assert.equal(obj['atlassian:work-item']?.assignee, undefined);
  }
});

test('an advisory links to the live Jira issue for the same component when one exists', () => {
  const seeded = {
    ...state,
    jiraIssues: [
      { ...state.jiraIssues[0], isLive: true, url: 'https://example.atlassian.net/browse/DC-7' },
    ],
  };
  const obj = toGraphObject(seeded.dcimAdvisories[0], seeded) as any;
  assert.equal(obj.url, 'https://example.atlassian.net/browse/DC-7');
});

test('the SDK\'s own validator accepts every advisory object', async () => {
  // The real @forge/teamwork-graph validator, not the test fake, by direct path.
  const { validateSetObjectsRequest } = await import(
    '../node_modules/@forge/teamwork-graph/out/utils/validators.js'
  );
  const objects = state.dcimAdvisories.map((a) => toGraphObject(a, state));
  assert.ok(objects.length > 0);
  assert.doesNotThrow(() => validateSetObjectsRequest(objects as any, undefined, undefined));
  assert.throws(() => validateSetObjectsRequest([] as any, undefined, undefined), 'and it does reject bad input');
});
