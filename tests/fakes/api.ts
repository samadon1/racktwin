import { respond, site } from './site';

export function route(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce(
    (out, s, i) => out + s + (i < values.length ? encodeURIComponent(String(values[i])) : ''),
    ''
  );
}

type Init = { method?: string; headers?: Record<string, string>; body?: string };

async function jira(as: 'user' | 'app', path: string, init: Init = {}) {
  if ((init.method ?? 'GET') === 'POST' && path === '/rest/api/3/issue' && site.beforeNextIssue) {
    const hook = site.beforeNextIssue;
    site.beforeNextIssue = null;
    await hook();
  }
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(init.body) : undefined;
  site.requests.push({ product: 'jira', as, method, path, body });
  if (as === 'user' && site.jiraAsUserStatus) return respond(site.jiraAsUserStatus, {});

  if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) {
    // Without action=create the first project returned is one the user can only view.
    const keys = path.includes('action=create') ? site.projects : ['READONLY', ...site.projects];
    return respond(200, { values: keys.map((key) => ({ key })) });
  }
  if (method === 'GET' && path.startsWith('/rest/api/3/mypermissions')) {
    const mine = as === 'user';
    return respond(200, {
      permissions: {
        ADMINISTER: { havePermission: mine && site.userIsAdmin },
        // As in Jira: with no project in the query, a project permission held anywhere counts.
        ADMINISTER_PROJECTS: {
          havePermission:
            mine &&
            site.userIsProjectAdmin &&
            (site.userAdminOnlyOf === null ||
              !path.includes('projectKey=') ||
              path.includes(`projectKey=${site.userAdminOnlyOf}`)),
        },
        EDIT_ISSUES: { havePermission: mine && site.userCanEditIssues },
      },
    });
  }
  // `/myself` needs read:jira-user, which the manifest does not request.
  if (method === 'GET' && path === '/rest/api/3/myself') return respond(403, { message: 'scope does not match' });
  if (method === 'GET' && path === '/rest/api/3/serverInfo') {
    return respond(200, { baseUrl: 'https://fake.atlassian.net' });
  }
  const meta = path.match(/^\/rest\/api\/3\/issue\/createmeta\/([^/]+)\/issuetypes/);
  if (method === 'GET' && meta) {
    if (!site.projects.includes(meta[1])) return respond(404, { errorMessages: ['No project'] });
    return respond(200, { issueTypes: site.issueTypes, total: site.issueTypes.length });
  }
  if (method === 'POST' && path === '/rest/api/3/issue') {
    if (site.jiraWriteStatus) return respond(site.jiraWriteStatus, { errorMessages: ['Refused'] });
    const projectKey = body?.fields?.project?.key;
    if (!site.projects.includes(projectKey)) {
      return respond(400, { errors: { project: 'project is required' } });
    }
    const type = site.issueTypes.find((t) => t.name === body?.fields?.issuetype?.name);
    if (!type || type.subtask) return respond(400, { errors: { issuetype: 'invalid' } });
    if (site.labelsNotOnScreen && body.fields.labels) {
      return respond(400, {
        errorMessages: [],
        errors: { labels: "Field 'labels' cannot be set. It is not on the appropriate screen, or unknown." },
      });
    }
    if (body.fields.description?.type !== 'doc') {
      return respond(400, { errors: { description: 'must be ADF' } });
    }
    const key = `${projectKey}-${site.issues.length + 1}`;
    site.issues.push({ key, fields: body.fields });
    return respond(201, { id: String(10000 + site.issues.length), key });
  }
  const read = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)\?fields=/);
  if (method === 'GET' && read) {
    const issue = site.issues.find((i) => i.key === read[1]);
    if (!issue) return respond(404, { errorMessages: ['Issue does not exist'] });
    return respond(200, { key: issue.key, fields: { summary: issue.fields.summary, labels: issue.fields.labels ?? [] } });
  }
  const comment = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/);
  if (method === 'POST' && comment) {
    if (site.jiraWriteStatus) return respond(site.jiraWriteStatus, { errorMessages: ['Refused'] });
    if (!site.issues.some((i) => i.key === comment[1])) return respond(404, {});
    site.comments.push({ issueKey: comment[1], body: body?.body });
    return respond(201, { id: '1' });
  }
  return respond(404, { errorMessages: [`Fake Jira has no ${method} ${path}`] });
}

function confluence(path: string, init: Init = {}) {
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(init.body) : undefined;
  site.requests.push({ product: 'confluence', method, path, body });
  if (site.confluenceStatus) return respond(site.confluenceStatus, { message: 'unavailable' });

  if (method === 'GET' && path.startsWith('/wiki/api/v2/spaces')) {
    return respond(200, { results: site.spaces });
  }
  if (method === 'POST' && path === '/wiki/api/v2/pages') {
    if (!site.spaces.some((s) => s.id === body?.spaceId)) return respond(404, {});
    if (site.pages.some((p) => p.spaceId === body.spaceId && p.title === body.title)) {
      return respond(400, { message: 'A page with this title already exists' });
    }
    const id = String(70000 + site.pages.length + 1);
    site.pages.push({ id, spaceId: body.spaceId, title: body.title });
    return respond(200, {
      id,
      title: body.title,
      _links: { webui: `/spaces/DC/pages/${id}`, base: 'https://fake.atlassian.net/wiki' },
    });
  }
  return respond(404, { message: `Fake Confluence has no ${method} ${path}` });
}

function graphRead(query: string) {
  site.requests.push({ product: 'graph', method: 'POST', path: 'graphql', body: query });
  if (!site.graphReadOk) return respond(403, {});
  if (site.graphReadError) return respond(200, { data: null, errors: [{ message: site.graphReadError }] });
  return respond(200, { data: { echo: 'racktwin' } });
}

const client = (as: 'user' | 'app') => ({
  requestJira: async (path: string, init?: Init) => jira(as, path, init),
  requestConfluence: async (path: string, init?: Init) => confluence(path, init),
  requestTeamworkGraph: async (query: string) => graphRead(query),
});

export const webTrigger = {
  getUrl: async (moduleKey: string) => `https://fake.hello.atlassian-dev.net/x1/${moduleKey}`,
};

const api = { asUser: () => client('user'), asApp: () => client('app') };
export default api;
