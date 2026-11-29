import api, { route } from '@forge/api';
import { holdIssueSummary } from './scenarios';
import { loadTwgConnection } from './storage';
import type {
  ActiveMaintenanceHold,
  FacilityState,
  LinkedConfluenceRunbook,
  LinkedJiraIssue,
} from './types';

function adf(paragraphs: string[]) {
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((text) => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    })),
  };
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

type RequestInit = { method?: string; headers?: Record<string, string>; body?: string };

/** Forge's "this user has not granted consent yet" failure, as a status or a thrown error. */
function isConsentError(err: unknown): boolean {
  const e = err as { status?: number; code?: string; message?: string };
  return (
    e?.status === 401 ||
    e?.code === 'NEEDS_AUTHENTICATION_ERR' ||
    /authentication required/i.test(e?.message ?? '')
  );
}

/**
 * Calls Jira as the signed-in user. Nothing is done on the app's authority unless the caller
 * passes `allowApp`, and then only for one failure: Atlassian documents that `asUser()` can
 * fail for a tool invoked through `rovo:mcp` when the user has not yet granted consent, and
 * recommends `asApp()` for that case.
 *
 * `allowApp` is used for two things only: harmless reads of site metadata, and creating a hold
 * issue in the project the hall was seeded in. It is never used for a project the caller
 * names, for comments, or for reading an issue.
 *
 * A 403 is never retried: it means the user is not allowed, and the app must not do it for
 * them. A generic network error is never retried either, because the first call may have
 * succeeded and a second POST would create a duplicate.
 */
async function requestJira(path: ReturnType<typeof route>, init?: RequestInit, allowApp = false) {
  if (!allowApp) return api.asUser().requestJira(path, init);
  try {
    const res = await api.asUser().requestJira(path, init);
    if (res.status !== 401) return res;
  } catch (err) {
    if (!isConsentError(err)) throw err;
  }
  console.warn('[RackTwin] No user consent for this call; using the app identity.');
  return api.asApp().requestJira(path, init);
}

/**
 * False only when Forge reports that this user has not granted the app consent yet. Used to
 * give the right reason when a permission check fails: "sign in once" is not "you may not".
 */
export async function userHasConsented(): Promise<boolean> {
  try {
    // Any call the manifest's scopes cover will do; only a consent failure counts as a no.
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/mypermissions?permissions=BROWSE_PROJECTS`);
    return res.status !== 401;
  } catch (err) {
    return !isConsentError(err);
  }
}

/**
 * Whether the signed-in user holds a Jira permission, or is a Jira administrator. Always asked
 * as the user with no fallback to the app, because the answer is about that person. Any failure
 * is a no.
 */
export async function userCan(
  permission: 'ADMINISTER_PROJECTS' | 'EDIT_ISSUES',
  scope: { projectKey?: string; issueKey?: string }
): Promise<boolean> {
  try {
    // With no project or issue, Jira answers a project permission as "in any project", which
    // would let an admin of some unrelated project through. Unscoped means Jira admin only.
    const scoped = Boolean(scope.issueKey || scope.projectKey);
    const wanted = scoped ? `ADMINISTER,${permission}` : 'ADMINISTER';
    const res = await api.asUser().requestJira(
      scope.issueKey
        ? route`/rest/api/3/mypermissions?permissions=${wanted}&issueKey=${scope.issueKey}`
        : scope.projectKey
          ? route`/rest/api/3/mypermissions?permissions=${wanted}&projectKey=${scope.projectKey}`
          : route`/rest/api/3/mypermissions?permissions=${wanted}`
    );
    if (!res.ok) return false;
    const data = (await res.json()) as {
      permissions?: Record<string, { havePermission?: boolean } | undefined>;
    };
    return (
      data.permissions?.ADMINISTER?.havePermission === true ||
      (scoped && data.permissions?.[permission]?.havePermission === true)
    );
  } catch {
    return false;
  }
}

async function resolveProjectKey(preferredKey?: string): Promise<string> {
  if (preferredKey) return preferredKey;
  // `action=create` skips projects the user can see but cannot create issues in.
  const res = await requestJira(route`/rest/api/3/project/search?action=create&maxResults=1`);
  if (res.ok) {
    const data = (await res.json()) as { values?: Array<{ key: string }> };
    if (data.values?.[0]) return data.values[0].key;
  }
  throw new Error('No Jira project is visible to you. Create a project, then retry.');
}

async function resolveIssueTypeName(projectKey: string): Promise<string> {
  try {
    const res = await requestJira(
      route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`,
      undefined,
      true
    );
    if (res.ok) {
      const data = (await res.json()) as {
        issueTypes?: Array<{ name: string; subtask?: boolean }>;
        values?: Array<{ name: string; subtask?: boolean }>;
      };
      // Cloud documents `issueTypes`; Data Center returns the same list under `values`.
      const types = (data.issueTypes ?? data.values ?? []).filter((t) => !t.subtask);
      const preferred = types.find((t) => t.name === 'Task') ?? types[0];
      if (preferred?.name) return preferred.name;
    }
  } catch (err) {
    console.warn('[RackTwin] Issue type lookup failed, using Task:', err);
  }
  return 'Task';
}

async function resolveSiteBaseUrl(known?: string): Promise<string> {
  if (known) return known.replace(/\/$/, '');
  try {
    const res = await requestJira(route`/rest/api/3/serverInfo`, undefined, true);
    if (res.ok) {
      const info = (await res.json()) as { baseUrl?: string };
      if (info.baseUrl) return info.baseUrl.replace(/\/$/, '');
    }
  } catch (err) {
    console.warn('[RackTwin] Could not resolve the site URL:', err);
  }
  return '';
}

async function createJiraIssue(params: {
  projectKey: string;
  issueTypeName: string;
  summary: string;
  descriptionLines: string[];
  labels: string[];
  baseUrl: string;
  /** See requestJira. True only for a hold issue in the hall's own project. */
  allowApp?: boolean;
}): Promise<{ key: string; url: string }> {
  const post = (withLabels: boolean) =>
    requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        fields: {
          project: { key: params.projectKey },
          issuetype: { name: params.issueTypeName },
          summary: params.summary,
          description: adf(params.descriptionLines),
          ...(withLabels ? { labels: params.labels } : {}),
        },
      }),
    }, params.allowApp === true);

  let response = await post(true);
  if (response.status === 400) {
    // Jira refuses any field that is not on the project's create screen. Labels are a nicety,
    // so drop them and try once more rather than lose the issue.
    const detail = await response.text();
    if (!/labels/i.test(detail)) throw new Error(`Jira returned 400: ${detail}`);
    response = await post(false);
  }
  if (!response.ok) {
    throw new Error(`Jira returned ${response.status}: ${await response.text()}`);
  }
  const created = (await response.json()) as { key: string };
  return { key: created.key, url: `${params.baseUrl}/browse/${created.key}` };
}

/**
 * True only if the signed-in user is a Jira administrator. Always asked as the user, with no
 * fallback to the app identity, because the answer is about that person.
 */
export async function isJiraAdmin(): Promise<boolean> {
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    if (!res.ok) return false;
    const data = (await res.json()) as {
      permissions?: { ADMINISTER?: { havePermission?: boolean } };
    };
    return data.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
  }
}

/** Reads an issue's summary and labels. Returns null if the issue cannot be read. */
export async function readIssueBrief(
  issueKey: string
): Promise<{ summary: string; labels: string[] } | null> {
  try {
    const res = await requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,labels`);
    if (!res.ok) return null;
    const data = (await res.json()) as { fields?: { summary?: string; labels?: string[] } };
    return { summary: data.fields?.summary ?? '', labels: data.fields?.labels ?? [] };
  } catch (err) {
    console.warn(`[RackTwin] Could not read ${issueKey}:`, err);
    return null;
  }
}

/** Adds a comment to an issue. Returns false instead of throwing so callers can carry on. */
export async function commentOnIssue(issueKey: string, text: string): Promise<boolean> {
  try {
    const res = await requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ body: adf([text]) }),
    });
    return res.ok;
  } catch (err) {
    console.warn(`[RackTwin] Could not comment on ${issueKey}:`, err);
    return false;
  }
}

async function createConfluencePage(params: {
  spaceId: string;
  title: string;
  htmlBody: string;
  baseUrl: string;
}): Promise<{ id: string; url: string }> {
  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      spaceId: params.spaceId,
      status: 'current',
      title: params.title,
      body: { representation: 'storage', value: params.htmlBody },
    }),
  });
  if (!response.ok) {
    throw new Error(`Confluence returned ${response.status}: ${await response.text()}`);
  }
  const page = (await response.json()) as {
    id: string;
    _links?: { webui?: string; base?: string };
  };
  const webui = page._links?.webui ?? `/pages/viewpage.action?pageId=${page.id}`;
  // Confluence returns its own base (which already ends in /wiki); prefer it over the Jira one.
  const base = page._links?.base ?? `${params.baseUrl}/wiki`;
  return { id: page.id, url: `${base}${webui}` };
}

const SEED_ISSUES: Array<{
  summary: string;
  issueType: LinkedJiraIssue['issueType'];
  priority: string;
  status: string;
  componentIds: string[];
  descriptionLines: string[];
}> = [
  {
    summary: 'CRAC-02 coolant pump seal replacement (scheduled maintenance)',
    issueType: 'maintenance',
    priority: 'High',
    status: 'Open',
    componentIds: ['CRAC-02', 'RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4'],
    descriptionLines: [
      'Asset: CRAC-02 (Vertiv Liebert XDU-160 liquid CDU). Primary loop for Zone B, cross-tie to Zone A.',
      'Impact: with CRAC-02 isolated, Zone B has 110 kW of cooling from CRAC-03 against a 171 kW GB200 load. 61 kW has no cooling path and the Zone B racks reach the 30°C throttle limit within about 7 to 12 minutes.',
      'Required: shed Zone B below 110 kW or hold Zone B deployments for the duration. Run the RackTwin blast-radius check before closing the isolation valves.',
    ],
  },
  {
    summary: 'RACK-B4 inlet manifold delta-T drift warning (+2.6°C)',
    issueType: 'incident',
    priority: 'High',
    status: 'Open',
    componentIds: ['RACK-B4', 'CRAC-02'],
    descriptionLines: [
      'Asset: RACK-B4 (16x NVIDIA GB200 NVL, 45 kW).',
      'Telemetry: quick-disconnect manifold pressure is 8% below baseline; inlet at 25.4°C, the warmest rack in the hall.',
      'Risk: RACK-B4 has the least thermal margin in Zone B and is the first rack to throttle if CRAC-02 is lost.',
    ],
  },
  {
    summary: 'Release: LLM-Cluster-v4.2 distributed training rollout (Zone B)',
    issueType: 'release',
    priority: 'Highest',
    status: 'Ready for deploy',
    componentIds: ['RACK-B4', 'RACK-B3', 'RACK-B2', 'RACK-B1'],
    descriptionLines: [
      'Release: LLM-Cluster-v4.2, a distributed training job targeting Zone B racks B1 to B4.',
      'Gate: must pass the RackTwin verify-deployment-window check before rollout. A HOLD_DEPLOY verdict blocks this release.',
    ],
  },
  {
    summary: 'PDU-B bus-bar infrared thermography and breaker calibration',
    issueType: 'maintenance',
    priority: 'Medium',
    status: 'Open',
    componentIds: ['PDU-B'],
    descriptionLines: [
      'Asset: PDU-B (Eaton 93PM, 400 kW breaker, 320 kW continuous).',
      'Impact: isolating PDU-B puts the full 284 kW hall load on PDU-A at 89% of its continuous limit, with no redundancy. Hold new workloads for the duration.',
    ],
  },
];

const SEED_RUNBOOKS: Array<{
  title: string;
  oemVendor: string;
  componentIds: string[];
  excerpt: string;
  htmlBody: string;
}> = [
  {
    title: 'OEM Runbook: Vertiv Liebert XDU-160 (CRAC-02) isolation and failover',
    oemVendor: 'Vertiv',
    componentIds: ['CRAC-02', 'CRAC-03', 'RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4'],
    excerpt:
      'Before isolating the CRAC-02 pump loop, bring Zone B heat load under 110 kW (the capacity of CRAC-03) or hold GB200 training rollouts. Otherwise Zone B racks reach the throttle limit within minutes.',
    htmlBody: `<h2>Vertiv Liebert XDU-160 (CRAC-02) isolation procedure</h2>
<p><strong>Facility:</strong> US-WEST-AI1 Hall 01. <strong>Protected racks:</strong> RACK-B1, RACK-B2, RACK-B3, RACK-B4.</p>
<ol>
  <li>Confirm CRAC-03 chilled-water flow is nominal (160 LPM or more).</li>
  <li>Run the <strong>RackTwin blast-radius check</strong> for <code>CRAC-02</code> before closing the isolation valves.</li>
  <li>If the verdict is HOLD_DEPLOY, create a <strong>Jira maintenance hold</strong> and pause <code>LLM-Cluster-v4.2</code>.</li>
  <li>Bring Zone B heat load to 110 kW or less before opening the pump housing.</li>
  <li>After the seal is replaced and flow is restored, release the hold.</li>
</ol>`,
  },
  {
    title: 'OEM Spec: NVIDIA GB200 liquid-cooled rack thermal and power limits',
    oemVendor: 'NVIDIA',
    componentIds: ['RACK-B1', 'RACK-B2', 'RACK-B3', 'RACK-B4', 'PDU-A', 'PDU-B'],
    excerpt:
      'GB200 NVL racks start GPU clock throttling above 30°C inlet coolant and shed workload at 35°C. Keep A+B dual-bus power for all training jobs; a single bus must stay under its continuous rating.',
    htmlBody: `<h2>NVIDIA GB200 NVL rack thermal and power limits</h2>
<ul>
  <li><strong>Nominal inlet coolant:</strong> 22°C to 26°C</li>
  <li><strong>GPU clock throttle threshold:</strong> 30°C inlet</li>
  <li><strong>Emergency workload shed:</strong> 35°C inlet</li>
  <li><strong>Power:</strong> dual A+B feed required. On failover a single bus must stay under 100% of its continuous rating (320 kW).</li>
</ul>`,
  },
];

/**
 * One-click demo setup: creates real Jira issues and Confluence runbook pages on the site so
 * every link in RackTwin opens something real. Safe to click twice: a seeded site is left alone.
 */
export async function seedLiveAtlassianDataCenter(
  state: FacilityState,
  options: { projectKey?: string; siteUrl?: string } = {}
): Promise<{
  state: FacilityState;
  createdJiraCount: number;
  createdConfluenceCount: number;
  notes: string[];
}> {
  if (state.seeded && state.jiraIssues.some((i) => i.isLive)) {
    return {
      state,
      createdJiraCount: 0,
      createdConfluenceCount: 0,
      notes: [`Already seeded in project ${state.projectKey}. Nothing new was created.`],
    };
  }

  const notes: string[] = [];
  const baseUrl = await resolveSiteBaseUrl(options.siteUrl);
  // The hall keeps the project it already belongs to. Seeding again from another project's
  // page must not hand the hall to that project's admins.
  const projectKey = await resolveProjectKey(state.projectKey || options.projectKey);
  const issueTypeName = await resolveIssueTypeName(projectKey);

  const liveIssues: LinkedJiraIssue[] = [];
  for (const spec of SEED_ISSUES) {
    try {
      const created = await createJiraIssue({
        projectKey,
        issueTypeName,
        summary: `[RackTwin] ${spec.summary}`,
        descriptionLines: spec.descriptionLines,
        labels: ['racktwin', 'dcim', spec.issueType],
        baseUrl,
      });
      liveIssues.push({
        key: created.key,
        summary: spec.summary,
        status: spec.status,
        priority: spec.priority,
        issueType: spec.issueType,
        componentIds: spec.componentIds,
        url: created.url,
        isLive: true,
      });
    } catch (err) {
      notes.push(`Jira issue "${spec.summary}" was not created: ${errorText(err)}`);
    }
  }

  const liveRunbooks: LinkedConfluenceRunbook[] = [];
  try {
    const spacesRes = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/spaces?status=current&limit=25`);
    if (!spacesRes.ok) {
      notes.push(`Confluence is not reachable on this site (HTTP ${spacesRes.status}); runbooks were not created.`);
    } else {
      const spaces = (await spacesRes.json()) as {
        results?: Array<{ id: string; key: string; type?: string }>;
      };
      // Any shared space will do. A personal space is the last resort.
      const space = spaces.results?.find((s) => s.type !== 'personal') ?? spaces.results?.[0];
      if (!space) {
        notes.push('No Confluence space exists yet. Create one and seed again to add the runbooks.');
      } else {
        const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
        for (const rb of SEED_RUNBOOKS) {
          try {
            const page = await createConfluencePage({
              spaceId: space.id,
              // Confluence titles are unique per space; the stamp keeps a re-seed from colliding.
              title: `${rb.title} (${stamp})`,
              htmlBody: rb.htmlBody,
              baseUrl,
            });
            liveRunbooks.push({
              id: page.id,
              title: rb.title,
              spaceKey: space.key,
              oemVendor: rb.oemVendor,
              componentIds: rb.componentIds,
              excerpt: rb.excerpt,
              url: page.url,
              isLive: true,
            });
          } catch (err) {
            notes.push(`Confluence page "${rb.title}" was not created: ${errorText(err)}`);
          }
        }
      }
    }
  } catch (err) {
    notes.push(`Confluence is not available on this site: ${errorText(err)}`);
  }

  const holds = state.jiraIssues.filter((i) => i.issueType === 'hold');
  return {
    state: {
      ...state,
      seeded: liveIssues.length > 0 || liveRunbooks.length > 0,
      seededAt: new Date().toISOString(),
      projectKey,
      siteUrl: baseUrl,
      jiraIssues: liveIssues.length > 0 ? [...holds, ...liveIssues] : state.jiraIssues,
      confluenceRunbooks: liveRunbooks.length > 0 ? liveRunbooks : state.confluenceRunbooks,
    },
    createdJiraCount: liveIssues.length,
    createdConfluenceCount: liveRunbooks.length,
    notes,
  };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Creates the Jira issue behind a maintenance hold. If Jira refuses (no project, no permission),
 * the gate is still locked with a local hold so safety never depends on the write succeeding,
 * and the reason is returned so the caller can say so.
 */
export async function createLiveMaintenanceHold(params: {
  state: FacilityState;
  componentId: string;
  reason: string;
  projectKey?: string;
  siteUrl?: string;
}): Promise<{ hold: Omit<ActiveMaintenanceHold, 'coveredRackIds'>; jiraError: string | null }> {
  const componentId = params.componentId.toUpperCase();
  const base = {
    id: `hold-${Date.now()}`,
    componentId,
    reason: params.reason,
    createdAt: new Date().toISOString(),
  };

  try {
    const baseUrl = await resolveSiteBaseUrl(params.siteUrl || params.state.siteUrl);
    const projectKey = await resolveProjectKey(params.projectKey || params.state.projectKey);
    const created = await createJiraIssue({
      projectKey,
      issueTypeName: await resolveIssueTypeName(projectKey),
      summary: holdIssueSummary(componentId),
      descriptionLines: [
        `Component: ${componentId}`,
        `Reason: ${params.reason}`,
        'Created by RackTwin. While this hold is active, verify-deployment-window returns HOLD_DEPLOY for every rack that depends on this component, for people, CI pipelines and coding agents alike.',
        'Release it from the RackTwin Command Center or by asking RackTwin Commander in Rovo.',
      ],
      labels: ['racktwin', 'maintenance-hold', 'deploy-gate'],
      baseUrl,
      // Only ever on the app's authority inside the project the hall was seeded in.
      allowApp: Boolean(params.state.projectKey) && projectKey === params.state.projectKey,
    });
    return {
      hold: { ...base, issueKey: created.key, issueUrl: created.url, isLive: true },
      jiraError: null,
    };
  } catch (err) {
    console.warn('[RackTwin] Jira hold issue was not created; locking the gate locally:', err);
    return {
      hold: {
        ...base,
        issueKey: `LOCAL-HOLD-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
        issueUrl: '',
        isLive: false,
      },
      jiraError: errorText(err),
    };
  }
}

export interface TwgStatus {
  /** The Teamwork Graph read API answered for this user. */
  readApiReachable: boolean;
  /** An admin has connected the RackTwin connector, so advisories can be ingested. */
  connectorConnected: boolean;
  connectionName: string | null;
  message: string;
}

/** Reports the real state of both halves of the Teamwork Graph integration. */
export async function probeTeamworkGraph(): Promise<TwgStatus> {
  const connection = await loadTwgConnection().catch(() => null);
  let readApiReachable = false;
  let readNote = '';
  try {
    const res = await api.asUser().requestTeamworkGraph('query racktwin_echo { echo(myString: "racktwin") }');
    if (!res.ok) {
      readNote = `read API returned HTTP ${res.status}`;
    } else {
      // GraphQL reports failures inside a 200, so the body decides, not the status.
      const body = (await res.json()) as {
        data?: { echo?: string };
        errors?: Array<{ message?: string }>;
      };
      readApiReachable = !body.errors?.length && body.data?.echo === 'racktwin';
      if (!readApiReachable) {
        readNote = `read API answered with an error (${body.errors?.[0]?.message ?? 'unexpected response'})`;
      }
    }
  } catch (err) {
    readNote = `read API unavailable (${errorText(err)})`;
  }

  const parts = [
    connection
      ? `Connector "${connection.name}" is connected`
      : 'Connector not connected yet (an admin connects it under Apps > Connected apps > RackTwin > Connections)',
    readApiReachable ? 'read API reachable' : readNote,
  ];
  return {
    readApiReachable,
    connectorConnected: connection !== null,
    connectionName: connection?.name ?? null,
    message: `${parts.join('; ')}.`,
  };
}
