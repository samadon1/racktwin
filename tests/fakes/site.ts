/**
 * An in-memory stand-in for one Atlassian site, used by the handler tests. It models only the
 * endpoints RackTwin calls, with the response shapes from the Atlassian REST documentation.
 */
export interface FakeRequest {
  product: 'jira' | 'confluence' | 'graph';
  as?: 'user' | 'app';
  method: string;
  path: string;
  body?: any;
}

export interface FakeSite {
  kv: Map<string, unknown>;
  requests: FakeRequest[];
  projects: string[];
  issueTypes: Array<{ name: string; subtask: boolean }>;
  issues: Array<{ key: string; fields: any }>;
  comments: Array<{ issueKey: string; body: any }>;
  spaces: Array<{ id: string; key: string; type: string }>;
  pages: Array<{ id: string; spaceId: string; title: string }>;
  graphObjects: Array<{ connectionId: string; objects: any[] }>;
  /** Failure switches. */
  jiraWriteStatus: number;
  /** Status every Jira call made as the user gets (0 = works). The app identity still works. */
  jiraAsUserStatus: number;
  /** The project's create screen has no Labels field. */
  labelsNotOnScreen: boolean;
  graphReadError: string;
  /** Runs once, just before the next Jira issue is created. Used to test concurrent changes. */
  beforeNextIssue: (() => Promise<void>) | null;
  userIsAdmin: boolean;
  userIsProjectAdmin: boolean;
  /** If set, the user is project admin of this project only (and of "some project" unscoped). */
  userAdminOnlyOf: string | null;
  userCanEditIssues: boolean;
  confluenceStatus: number;
  graphReadOk: boolean;
  graphRejectIds: string[];
}

function fresh(): FakeSite {
  return {
    kv: new Map(),
    requests: [],
    projects: ['OPS'],
    issueTypes: [
      { name: 'Subtask', subtask: true },
      { name: 'Task', subtask: false },
      { name: 'Bug', subtask: false },
    ],
    issues: [],
    comments: [],
    spaces: [
      { id: '8001', key: '~me', type: 'personal' },
      { id: '9001', key: 'DC', type: 'collaboration' },
    ],
    pages: [],
    graphObjects: [],
    jiraWriteStatus: 0,
    jiraAsUserStatus: 0,
    labelsNotOnScreen: false,
    graphReadError: '',
    beforeNextIssue: null,
    userIsAdmin: true,
    userIsProjectAdmin: true,
    userAdminOnlyOf: null,
    userCanEditIssues: true,
    confluenceStatus: 0,
    graphReadOk: true,
    graphRejectIds: [],
  };
}

export const site: FakeSite = fresh();

/** Wipes the fake site back to a clean, healthy one. */
export function resetSite(): FakeSite {
  Object.assign(site, fresh());
  return site;
}

export function respond(status: number, data: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => (typeof data === 'string' ? data : JSON.stringify(data)),
  };
}
