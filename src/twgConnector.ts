import { graph, types } from '@forge/teamwork-graph';
import {
  clearTwgConnection,
  loadFacilityState,
  loadTwgConnection,
  saveFacilityState,
  saveTwgConnection,
} from './storage';
import type { DcimAdvisory, FacilityState } from './types';

/**
 * Teamwork Graph connector (`graph:connector`) for RackTwin DCIM advisories.
 *
 * What is ingested: industrial hardware advisories as `atlassian:work-item` and OEM maintenance
 * bulletins as `atlassian:document`. Nothing else. No personal data, email, calendar, HR,
 * health or financial records ever leave this app.
 *
 * Lifecycle: an admin connects the connector under Atlassian Administration > Apps > Connected
 * apps > RackTwin > Connections. Forge then calls `onConnectionChange` with a connection id,
 * which every ingestion call needs. Until that happens, sync reports `not_connected` honestly.
 */

type ConnectionChange = {
  action?: 'CREATED' | 'UPDATED' | 'DELETED';
  name?: string;
  connectionId?: string;
};

const WORKSPACE_VISIBLE: types.Permissions[] = [
  { accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] },
];

export interface TwgSyncResult {
  mode: 'live' | 'not_connected' | 'error';
  syncedCount: number;
  rejectedCount: number;
  /** External ids Teamwork Graph refused, so they are never shown as ingested. */
  rejectedIds: string[];
  message: string;
  objects: Array<{ externalId: string; objectType: string; title: string }>;
}

/** Where an advisory links to: the Jira issue tracking the same component if one exists. */
function advisoryUrl(advisory: DcimAdvisory, state: FacilityState): string {
  const issue = state.jiraIssues.find(
    (i) => i.isLive && i.componentIds.some((c) => advisory.componentIds.includes(c))
  );
  return issue?.url || state.siteUrl || 'https://github.com/samadon1/racktwin';
}

/** Maps a RackTwin advisory onto the Teamwork Graph object schema. Exported for tests. */
export function toGraphObject(
  advisory: DcimAdvisory,
  state: FacilityState
): types.WorkItemObject | types.DocumentObject {
  const description = `${advisory.summary} Components: ${advisory.componentIds.join(', ')}. Severity: ${advisory.severity}. Source: ${advisory.sourceSystem}.`;
  const base = {
    schemaVersion: '2.0',
    id: advisory.externalId,
    // The highest number wins. The object's link changes once the site is seeded, so each sync
    // must outrank the last one.
    updateSequenceNumber: Date.now(),
    displayName: advisory.title,
    description,
    url: advisoryUrl(advisory, state),
    createdAt: advisory.updatedAt,
    lastUpdatedAt: advisory.updatedAt,
    permissions: WORKSPACE_VISIBLE,
  };

  if (advisory.objectType === 'atlassian:document') {
    return {
      ...base,
      'atlassian:document': {
        // The SDK types mark `category` optional, but the live ingestion API rejects a document without it.
        type: { category: 'DOCUMENT', mimeType: 'text/plain' },
        content: { mimeType: 'text/plain', text: description },
        labels: ['racktwin', 'dcim', advisory.severity, ...advisory.componentIds],
      },
    };
  }
  return {
    ...base,
    'atlassian:work-item': {
      status: 'Open',
      // The live ingestion API only accepts the upper-case names, whatever the SDK types say.
      subtype: (advisory.severity === 'critical' ? 'INCIDENT' : 'ISSUE') as never,
      workItemProject: { id: state.facilityId, name: state.facilityName },
    },
  };
}

/** Ingests the advisories through the connected Teamwork Graph connection, if there is one. */
export async function syncDcimAdvisoriesToTwg(state: FacilityState): Promise<TwgSyncResult> {
  const objects = state.dcimAdvisories.map((a) => ({
    externalId: a.externalId,
    objectType: a.objectType,
    title: a.title,
  }));

  const connection = await loadTwgConnection();
  if (!connection) {
    return {
      mode: 'not_connected',
      syncedCount: 0,
      rejectedCount: 0,
      rejectedIds: [],
      message: `${objects.length} advisories are ready to ingest. Connect the RackTwin connector in Atlassian Administration (Apps > Connected apps > RackTwin > Connections) to send them to Teamwork Graph.`,
      objects,
    };
  }

  try {
    const response = await graph.setObjects({
      connectionId: connection.connectionId,
      objects: state.dcimAdvisories.map((a) => toGraphObject(a, state)),
    });
    const rejected = response.results?.rejected ?? [];
    if (!response.success) {
      return {
        mode: 'error',
        syncedCount: 0,
        rejectedCount: objects.length,
        rejectedIds: objects.map((o) => o.externalId),
        message: `Teamwork Graph rejected the sync: ${response.error ?? 'unknown error'}.`,
        objects,
      };
    }
    for (const r of rejected) {
      console.warn('[RackTwin] Teamwork Graph rejected object', JSON.stringify(r));
    }
    // A rejection names its object by entity id. Match on the serialised entry so the exact
    // key name inside `entityId` does not matter.
    const rejectedText = rejected.map((r) => JSON.stringify(r));
    let rejectedIds = objects
      .map((o) => o.externalId)
      .filter((id) => rejectedText.some((text) => text.includes(`"${id}"`)));
    // If a rejection cannot be tied to an advisory, claim nothing rather than guess.
    if (rejectedIds.length < rejected.length) rejectedIds = objects.map((o) => o.externalId);
    const accepted = objects.length - rejectedIds.length;
    return {
      mode: 'live',
      syncedCount: accepted,
      rejectedCount: rejected.length,
      rejectedIds,
      message:
        rejected.length === 0
          ? `Ingested ${accepted} DCIM advisories into Teamwork Graph via "${connection.name}".`
          : `Ingested ${accepted} DCIM advisories; ${rejected.length} were rejected (see app logs).`,
      objects,
    };
  } catch (err) {
    return {
      mode: 'error',
      syncedCount: 0,
      rejectedCount: objects.length,
      rejectedIds: objects.map((o) => o.externalId),
      message: `Teamwork Graph sync failed: ${err instanceof Error ? err.message : String(err)}.`,
      objects,
    };
  }
}

/** Records a sync outcome on a facility state. Pure, so it can be applied to a fresh copy. */
export function applySyncResult(state: FacilityState, twgSync: TwgSyncResult): FacilityState {
  const live = twgSync.mode === 'live';
  return {
    ...state,
    twgSyncMode: twgSync.mode,
    lastTwgSyncAt: live ? new Date().toISOString() : state.lastTwgSyncAt,
    dcimAdvisories: state.dcimAdvisories.map((a) => ({
      ...a,
      syncedToTwg: live && !twgSync.rejectedIds.includes(a.externalId),
    })),
  };
}

/**
 * Runs a sync and saves the outcome. The network call is slow, so the outcome is applied to a
 * state loaded after it returns: a hold or fault changed in the meantime is not overwritten.
 */
export async function syncAndSave(): Promise<{ state: FacilityState; twgSync: TwgSyncResult }> {
  const twgSync = await syncDcimAdvisoriesToTwg(await loadFacilityState());
  // Advisory titles and counts only: nothing personal goes to the log.
  console.log('[RackTwin] Teamwork Graph sync:', twgSync.mode, twgSync.message);
  const state = applySyncResult(await loadFacilityState(), twgSync);
  await saveFacilityState(state);
  return { state, twgSync };
}

/**
 * `graph:connector` lifecycle hook. The docs show the payload both at the top level and nested
 * under `body`, so accept either.
 */
export async function onConnectionChange(
  request: ConnectionChange & { body?: ConnectionChange }
): Promise<{ success: true }> {
  const event = request?.body ?? request ?? {};
  console.log('[RackTwin] Teamwork Graph connection change:', event.action);

  if (event.action === 'DELETED') {
    // Atlassian removes the connection's data itself; we only stop ingesting.
    await clearTwgConnection();
    const state = await loadFacilityState();
    await saveFacilityState({
      ...state,
      twgSyncMode: 'not_connected',
      dcimAdvisories: state.dcimAdvisories.map((a) => ({ ...a, syncedToTwg: false })),
    });
    return { success: true };
  }

  if (event.connectionId) {
    await saveTwgConnection({
      connectionId: event.connectionId,
      name: event.name ?? 'RackTwin DCIM',
      connectedAt: new Date().toISOString(),
    });
    await syncAndSave();
  }
  return { success: true };
}
