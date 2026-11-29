import { WhereConditions, kvs } from '@forge/kvs';
import { createInitialFacilityState, defaultMaintenanceWindows } from './topology';
import type { ActiveMaintenanceHold, FacilityState } from './types';

// v2: the facility model gained bus continuous limits, cross-tie limits and scoped holds.
const FACILITY_STATE_KEY = 'racktwin:facility:v2';
const TWG_CONNECTION_KEY = 'racktwin:twg:connection';

export interface TwgConnection {
  connectionId: string;
  name: string;
  connectedAt: string;
}

/**
 * Holds are the one thing in the hall that must never be lost, so each lives under its own key.
 * Placing or releasing one is a single write that cannot be undone by anyone saving the rest of
 * the hall (a fault toggle, a seed, a graph sync) from a copy they loaded a moment earlier.
 */
const HOLD_PREFIX = 'racktwin:hold:';

async function loadHolds(): Promise<ActiveMaintenanceHold[]> {
  const holds: ActiveMaintenanceHold[] = [];
  let cursor: string | undefined;
  do {
    let query = kvs.query().where('key', WhereConditions.beginsWith(HOLD_PREFIX)).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany<ActiveMaintenanceHold>();
    for (const r of page.results) holds.push(r.value);
    cursor = page.nextCursor;
  } while (cursor);
  return holds.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Stores a new hold. One issue is one hold, and that is enforced by the store itself: if a hold
 * already exists under this issue key the write fails, so two callers racing on the same issue
 * can never overwrite each other's hold.
 */
export async function saveHold(hold: ActiveMaintenanceHold): Promise<void> {
  try {
    await kvs.set(`${HOLD_PREFIX}${hold.issueKey}`, hold, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (err) {
    const existing = await kvs.get<ActiveMaintenanceHold>(`${HOLD_PREFIX}${hold.issueKey}`);
    // If the stored hold is this very one, the write went through and only its reply was lost.
    if (existing && existing.id === hold.id) return;
    if (existing) throw new Error(`${hold.issueKey} is already an active hold.`);
    throw err;
  }
}

export async function deleteHold(issueKey: string): Promise<void> {
  await kvs.delete(`${HOLD_PREFIX}${issueKey}`);
}

export async function deleteAllHolds(): Promise<void> {
  for (const hold of await loadHolds()) await deleteHold(hold.issueKey);
}

/**
 * The first load on a fresh install saves the starting hall. Its planned maintenance window is
 * set relative to that moment, so it has to be fixed once or it would never actually arrive.
 */
async function firstState(): Promise<FacilityState> {
  const initial = createInitialFacilityState();
  await kvs.set(FACILITY_STATE_KEY, initial);
  return initial;
}

export async function loadFacilityState(): Promise<FacilityState> {
  const saved = await kvs.get<FacilityState>(FACILITY_STATE_KEY);
  const base =
    saved && Array.isArray(saved.racks) && saved.racks.length > 0
      ? // States saved before planned maintenance existed get the demo window.
        saved.maintenanceWindows
        ? saved
        : { ...saved, maintenanceWindows: defaultMaintenanceWindows() }
      : await firstState();

  // Holds saved inside the state by an older version move to their own keys, once: the state
  // is then rewritten without them, so a later load can never bring a released hold back.
  if (base.activeHolds?.length) {
    for (const legacy of base.activeHolds) {
      // Never overwrite: if another load already moved this hold, or it has since been
      // replaced, the stored one stands.
      await kvs
        .set(`${HOLD_PREFIX}${legacy.issueKey}`, legacy, { keyPolicy: 'FAIL_IF_EXISTS' })
        .catch(() => undefined);
    }
    await kvs.set(FACILITY_STATE_KEY, { ...base, activeHolds: [] });
  }
  return { ...base, activeHolds: await loadHolds() };
}

/**
 * For use after a hold has already been placed or released. That change is the one that
 * matters and it is done, so a failure to update the rest of the record is logged, not thrown:
 * the caller must be told what really happened to the hold.
 */
export async function saveFacilityStateBestEffort(state: FacilityState): Promise<void> {
  try {
    await saveFacilityState(state);
  } catch (err) {
    console.warn('[RackTwin] Hold change is saved, but the issue list could not be updated:', err);
  }
}

/** Saves everything except holds, which only saveHold and deleteHold may change. */
export async function saveFacilityState(state: FacilityState): Promise<void> {
  await kvs.set(FACILITY_STATE_KEY, { ...state, activeHolds: [] });
}

/** The Teamwork Graph connection lives outside facility state so a demo reset never drops it. */
export async function loadTwgConnection(): Promise<TwgConnection | null> {
  return (await kvs.get<TwgConnection>(TWG_CONNECTION_KEY)) ?? null;
}

export async function saveTwgConnection(connection: TwgConnection): Promise<void> {
  await kvs.set(TWG_CONNECTION_KEY, connection);
}

export async function clearTwgConnection(): Promise<void> {
  await kvs.delete(TWG_CONNECTION_KEY);
}

const PIPELINE_GATE_KEY = 'racktwin:pipeline-gate';

/** Only a hash of the pipeline token is stored, so a storage read never reveals a usable token. */
export interface PipelineGateRecord {
  tokenHash: string;
  createdAt: string;
}

export async function loadPipelineGate(): Promise<PipelineGateRecord | null> {
  return (await kvs.get<PipelineGateRecord>(PIPELINE_GATE_KEY)) ?? null;
}

export async function savePipelineGate(record: PipelineGateRecord): Promise<void> {
  await kvs.set(PIPELINE_GATE_KEY, record);
}

export async function clearPipelineGate(): Promise<void> {
  await kvs.delete(PIPELINE_GATE_KEY);
}
