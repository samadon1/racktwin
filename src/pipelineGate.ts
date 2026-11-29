import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { MAX_RUNTIME_HOURS, parsePowerKw } from './actions';
import { evaluateDeploymentWindow } from './simulation';
import {
  clearPipelineGate,
  loadFacilityState,
  loadPipelineGate,
  savePipelineGate,
} from './storage';

/**
 * The pipeline gate: the deploy gate over plain HTTPS, for CI systems that cannot do the OAuth
 * sign-in MCP needs. It is a Forge web trigger, so the URL is public and the handler does its
 * own authentication with a bearer token. It is read-only: it answers the gate question and
 * cannot change the hall, create holds or touch Jira.
 */
type GateRequest = {
  method?: string;
  body?: string;
  headers?: Record<string, string[] | undefined>;
};

type GateResponse = {
  statusCode: number;
  headers: Record<string, string[]>;
  body: string;
};

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function reply(statusCode: number, data: Record<string, unknown>): GateResponse {
  return {
    statusCode,
    headers: { 'Content-Type': ['application/json'], 'Cache-Control': ['no-store'] },
    body: JSON.stringify(data),
  };
}

/** Every refusal carries safeToDeploy: false, so a script that only reads that field stops. */
const refuse = (statusCode: number, error: string) =>
  reply(statusCode, { safeToDeploy: false, verdict: 'HOLD_DEPLOY', error });

function bearerToken(headers: GateRequest['headers']): string {
  for (const [name, values] of Object.entries(headers ?? {})) {
    if (name.toLowerCase() !== 'authorization') continue;
    const match = /^Bearer\s+(\S+)$/i.exec(values?.[0] ?? '');
    if (match) return match[1];
  }
  return '';
}

/** Creates a new token, replacing any earlier one. The plain token is returned once only. */
export async function issuePipelineToken(): Promise<{ token: string; createdAt: string }> {
  const token = `rt_${randomBytes(24).toString('hex')}`;
  const createdAt = new Date().toISOString();
  await savePipelineGate({ tokenHash: hash(token), createdAt });
  return { token, createdAt };
}

export async function revokePipelineToken(): Promise<void> {
  await clearPipelineGate();
}

export async function handler(request: GateRequest): Promise<GateResponse> {
  if ((request.method ?? '').toUpperCase() !== 'POST') return refuse(405, 'Use POST.');

  const record = await loadPipelineGate();
  if (!record) {
    return refuse(403, 'The pipeline gate is not enabled. Create a token in the RackTwin Command Center.');
  }
  const given = Buffer.from(hash(bearerToken(request.headers)));
  const expected = Buffer.from(record.tokenHash);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return refuse(401, 'Missing or wrong bearer token.');
  }

  let input: {
    targetRackOrZone?: unknown;
    workloadName?: unknown;
    additionalPowerKw?: unknown;
    expectedRuntimeHours?: unknown;
  };
  try {
    input = JSON.parse(request.body || '{}');
  } catch {
    return refuse(400, 'The body must be JSON.');
  }
  if (typeof input.targetRackOrZone !== 'string' || !input.targetRackOrZone.trim()) {
    return refuse(400, 'targetRackOrZone is required, for example RACK-B4, ZONE-B or ALL.');
  }

  const kw = input.additionalPowerKw === undefined ? 12 : parsePowerKw(input.additionalPowerKw);
  if (kw === null) return refuse(400, 'additionalPowerKw must be a number of kW, zero or more.');
  const runtime =
    input.expectedRuntimeHours === undefined ? 0 : parsePowerKw(input.expectedRuntimeHours);
  if (runtime === null || runtime > MAX_RUNTIME_HOURS) {
    return refuse(400, `expectedRuntimeHours must be a number of hours from 0 to ${MAX_RUNTIME_HOURS}.`);
  }
  const check = evaluateDeploymentWindow(
    await loadFacilityState(),
    input.targetRackOrZone,
    typeof input.workloadName === 'string' && input.workloadName.trim()
      ? input.workloadName.trim()
      : 'unnamed workload',
    kw,
    { runtimeHours: runtime }
  );

  return reply(200, {
    verdict: check.verdict,
    safeToDeploy: check.safeToDeploy,
    shipConfidenceScore: check.shipConfidenceScore,
    summary: check.summary,
    blockers: check.blockers,
    cautions: check.cautions,
    margins: check.margins,
    expectedRuntimeHours: check.expectedRuntimeHours,
    plannedMaintenance: check.plannedMaintenance,
    activeHolds: check.activeHolds.map((h) => ({
      issueKey: h.issueKey,
      componentId: h.componentId,
      issueUrl: h.issueUrl,
    })),
  });
}
