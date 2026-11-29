---
name: racktwin-deployment-gate
description: Check data center cooling and power before deploying GPU or cluster workloads. Use before any kubectl apply, helm upgrade, Slurm submission or release promotion that targets physical racks managed in RackTwin, and before scheduling maintenance on a cooling unit or power bus.
---

# RackTwin deployment gate

RackTwin models a data center hall (cooling units, power buses, GPU racks) next to the Jira and Confluence work tied to it. This skill lets an agent ask it one question before acting: is it safe to deploy this, here, right now?

The answer comes from a deterministic engine, not a language model. Treat it as a hard gate.

## Connect

RackTwin serves its tools through Atlassian MCP.

```bash
claude mcp add --transport http racktwin https://mcp.atlassian.com/forge/<appId>
```

`<appId>` is the UUID at the end of `app.id` in the deployed app's `manifest.yml`. The Agents panel of the RackTwin Command Center shows the full command with the id filled in.

Sign-in is Atlassian OAuth 2.1. You choose the site and approve the tools, and every call then runs with your own Jira and Confluence permissions. A site admin must first enable the tools under Atlassian Administration, Apps, Connected apps, RackTwin.

## The rule

1. **Call `verify-deployment-window` before every deployment** to physical infrastructure.
2. **`HOLD_DEPLOY` means stop.** Do not deploy. Do not retry with a smaller power number to get under the line. Report the `blockers` to the operator, with the linked Jira issues and runbooks.
3. **`CAUTION` means ask.** Show the operator the `cautions` and proceed only if they confirm.
4. **`SHIP` means go.** `safeToDeploy` is `true` only for this verdict.
5. **If the call fails or times out, treat it as `HOLD_DEPLOY`.** No answer is not permission.

## Tools

### `verify-deployment-window`

The gate. Adds the workload's power to the target, re-runs the model and answers for those racks.

| Input | Type | Notes |
| --- | --- | --- |
| `targetRackOrZone` | string, required | A rack (`RACK-B4`), a zone (`ZONE-A`, `ZONE-B`) or `ALL`. |
| `workloadName` | string, required | For example `LLM-Cluster-v4.2`. |
| `additionalPowerKw` | number | Extra power the workload draws. Defaults to 12. |
| `expectedRuntimeHours` | number | How long the workload will run. If you know it, send it: the gate then also checks planned maintenance inside that time, and can block a job that is safe to start but would be caught by a repair a few hours in. At most 720 (30 days); longer is refused. |

Returns `verdict`, `safeToDeploy`, `shipConfidenceScore`, a one-line `summary`, `blockers`, `cautions`, `margins` (peak inlet after deploy against the throttle limit, spare zone cooling, spare single-bus power), the affected racks, and linked Jira issues, runbooks, advisories and holds.

A target RackTwin does not know returns `HOLD_DEPLOY` with the list of valid targets. Fix the target, do not guess.

```json
{
  "verdict": "HOLD_DEPLOY",
  "safeToDeploy": false,
  "shipConfidenceScore": 34,
  "summary": "Blocked: do not deploy \"LLM-Cluster-v4.2\" (+12 kW) on RACK-B4. RACK-B4: Inlet settles at 37.9°C, above the 35°C trip limit. Throttling in about 4 min, emergency shed in about 13 min.",
  "blockers": ["RACK-B4: Inlet settles at 37.9°C, above the 35°C trip limit. ..."],
  "margins": { "targetPeakInletTempC": 37.9, "inletThrottleLimitC": 30, "zoneCoolingSpareKw": -73, "failoverBusSpareKw": 24 }
}
```

### `check-rack-blast-radius`

A what-if for maintenance planning. It does not change anything.

| Input | Type | Notes |
| --- | --- | --- |
| `componentId` | string, required | `CRAC-01..03`, `PDU-A`, `PDU-B`, `RACK-A1..B4`. |
| `scenario` | string | `offline` (default), `degraded`, or `thermal_spike` for a rack. |

Returns the verdict and score for that failure, the score breakdown, per-zone heat balance, per-bus load, each affected rack with its projected inlet temperature and minutes to throttle, and the Jira issues, runbooks and advisories in the blast radius.

### `get-facility-telemetry`

Current state of the hall: margins, rack temperatures, anything out of service, active holds, and `contingencies`, a ranked list of what each single failure would cause. Use `contingencies` to answer "what is the weakest point?". Optional `zone` input filters the rack list.

### `create-maintenance-hold`

Creates a Jira issue and locks the gate for every rack that depends on the component. Inputs: `componentId` (required), `reason` (required), `projectKey` (optional).

Only call this after the operator agrees. It writes to Jira. If a hold already exists for the component it returns that hold instead of making a second one.

### `release-maintenance-hold`

Releases a hold by `issueKey` and comments on the Jira issue. Only call this when the operator confirms the work is finished. Releasing a hold does not override the physics: if the hall is still unsafe, the gate still says so.

## Worked example

> Operator: roll out LLM-Cluster-v4.2 to Zone B.

1. Call `verify-deployment-window` with `targetRackOrZone: "ZONE-B"`, `workloadName: "LLM-Cluster-v4.2"`, and the job's expected power.
2. The verdict is `HOLD_DEPLOY`: CRAC-02 is offline for a pump seal replacement and Zone B is 61 kW short of cooling.
3. Do not deploy. Tell the operator the blocker, the time to throttle, and the linked maintenance issue and Vertiv runbook.
4. Offer to call `create-maintenance-hold` on `CRAC-02` so the next pipeline run is blocked too.
5. Offer a real alternative: check `ZONE-A` with the same call.
