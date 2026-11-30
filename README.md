# RackTwin

**A deployment gate that knows what the building is doing.**
Built on Atlassian Forge, Rovo agents, Atlassian MCP and Teamwork Graph for Codegeist 2026.

[Watch the demo video](https://www.youtube.com/watch?v=rfxtfA-lUUM) (2:49).

![RackTwin inside Jira with CRAC-02 offline: Zone B racks heading into thermal throttling](./docs/media/crac-02-offline.jpg)

![Walkthrough: CRAC-02 goes offline, Zone B heats up, the gate closes](./docs/media/walkthrough.gif)

## The problem

In an AI data center, the facilities team tracks cooling and power maintenance in Jira and keeps OEM procedures in Confluence. The software team, and now their coding agents, ship GPU workloads from a different set of tools. Neither side sees the other.

So a technician isolates a cooling unit for a pump seal replacement at the same moment a release pipeline schedules a training job onto the racks that unit was cooling. Minutes later the GPUs throttle. Nobody did anything wrong. The two halves of the picture were never in the same place.

## What RackTwin does

RackTwin puts the physical hall and the software work in one model, inside Jira and Confluence, and answers one question for people and agents alike: **is it safe to deploy this, here, right now?**

- **A live 3D twin of the hall.** Click any cooling unit, power bus or rack, take it out of service, and watch the effect spread to the racks that depend on it, then to the Jira releases and Confluence runbooks tied to those racks.
- **A deterministic engine, not an LLM guess.** Heat balance per cooling zone, load flow per power bus, and a thermal model that says how many minutes each rack has before it throttles. Same input, same answer, every time.
- **N-1 analysis, always on.** RackTwin continuously asks "what if one more thing fails?" for every cooling unit and power bus, and ranks the answers. In the demo hall it finds the one failure the hall cannot absorb before anyone schedules maintenance on it.
- **A score you can audit.** Ship Confidence starts at 100 and every deduction is listed with its reason.
- **Maintenance holds that actually hold.** One click creates a Jira issue and locks the gate for exactly the racks that depend on the affected component. Releasing the hold reopens it and leaves a comment on the issue.
- **The answer on the issue.** Open the pump repair issue in Jira and a panel says what starting that work now would do: which racks, how hot, how many minutes. Open a release issue and it shows whether that release may ship. One button turns the repair issue itself into the maintenance hold, with no second issue to track.
- **The same gate for agents.** A Rovo agent and an MCP server expose the same five tools, backed by the same functions. Claude Code, Cursor or a CI job gets the same verdict a person sees in Jira.

![Thermal view of the same fault](./docs/media/thermal-view.jpg)

![The impact panel on a Jira maintenance issue](./docs/media/issue-panel.jpg)

## How it uses the Atlassian platform

![RackTwin architecture](./docs/media/architecture.svg)


| Module | What it is for |
| --- | --- |
| `jira:projectPage` | The Command Center: 3D twin, fault injection, N-1 ranking, deploy gate console. |
| `jira:issuePanel` | **RackTwin impact** on the issue itself. A maintenance issue shows what taking its unit out of service would do right now. A release issue shows the deploy gate for its racks. |
| `macro` | A compact live status card for Confluence runbooks, so the person following a procedure sees the hall's real state before closing a valve. |
| `rovo:agent` | **RackTwin Commander**. Answers only from tool results, never from memory. |
| `rovo:mcp` | The same tools over Atlassian MCP for coding agents and pipelines. See [SKILL.md](./SKILL.md). |
| `action` (x5) | `verify-deployment-window`, `check-rack-blast-radius`, `get-facility-telemetry`, `create-maintenance-hold`, `release-maintenance-hold`. Shared by the agent and the MCP server. |
| `webtrigger` | The gate over plain HTTPS with a bearer token, for CI jobs that cannot do an OAuth sign-in. Read-only. See [examples/](./examples). |
| `graph:connector` | Ingests DCIM hardware advisories into Teamwork Graph as `atlassian:work-item` and `atlassian:document` objects. |

The gate also reads those advisories back: an open advisory on a rack you are deploying to turns a SHIP into a CAUTION.

## The model

The engine is a small lumped model. Every constant lives in one object, `MODEL` in [`src/simulation.ts`](./src/simulation.ts).

**Cooling.** Each zone's heat load is the sum of its racks' power. Cooling units are allocated to the zones they can reach: dedicated units first, then shared units to their primary zone, then spill-over through the cross-tie, capped by the manifold limit. Heat left over has no cooling path, and each rack takes a share in proportion to its load.

**Temperature and time.** A rack's steady-state inlet rise is `uncooled kW x 0.44 °C/kW`, plus small terms for a lost or degraded loop. The approach to that temperature is first order with a 9 minute time constant, so the time to cross a limit is `tau x ln((T_steady - T_now) / (T_steady - T_limit))`. That is what draws the thermal runway chart and gives the "7 min to throttle" figures.

**Power.** Each rack shares its load across its live feeds. A bus may carry 80% of its breaker rating continuously. Redundancy is intact only when both buses are in service and either one could carry the whole hall inside that limit.

**Score.** 100, minus: cooling unit out (10), heat with no cooling path (12), power redundancy lost (26), each throttling rack (10) and 6 more if it will pass its trip limit, each overloaded rack (8), each rack with reduced margin (3), a release aimed at impacted racks (4), each active hold (6), and a standing 6 when everything is healthy but one failure would not be survivable. Under 60, any critical rack, or any hold means HOLD_DEPLOY.

**The gate.** `verify-deployment-window` adds the workload's power to the target racks, re-runs the model and answers for those racks. It blocks on a hold that covers the target, a target rack that would throttle, or a workload that would remove power redundancy. It cautions when the workload would turn a survivable failure into an unsurvivable one, or when an open advisory names the target. A target zone left short of cooling is a blocker in its own right, before any rack has crossed a limit. An unknown target is a HOLD, never a SHIP.

**Planned maintenance.** The gate also takes the workload's expected runtime. With it, every planned outage inside that time is checked: the hall is re-run with the scheduled unit out of service and the workload still drawing power. A window that is already under way counts even when no runtime is given, and a window RackTwin cannot evaluate (an unknown unit, unreadable dates) is a caution, never a silent pass. In the demo hall, the CRAC-02 pump repair is six hours out, so a four hour Zone B job is not blocked and an eight hour one is.

These are engineering approximations for a demo hall, not a CFD study. In production the topology and coefficients would come from the site's DCIM system. The interfaces are built for that swap: the model takes a `FacilityState` and nothing else.

### The demo hall

`HALL-AI-01`: eight racks in two zones, 284 kW.

| | Zone A | Zone B |
| --- | --- | --- |
| Racks | A1 to A4, inference, storage, control | B1 to B4, 16x GB200 training racks |
| Heat load | 113 kW | 171 kW |
| Cooling | CRAC-01 (170 kW) | CRAC-02 (170 kW, cross-tied to A) + CRAC-03 (110 kW) |

Zone B was built for less load than it now carries. CRAC-03 alone gives 110 kW against 171 kW, so losing CRAC-02 leaves 61 kW with nowhere to go. That is the one unsurvivable single failure, it is exactly the unit Jira has scheduled for a pump seal replacement, and it is the story the demo tells.

| Scenario | Verdict | Score | What happens |
| --- | --- | --- | --- |
| Nominal | SHIP | 94 | Everything in service. Minus 6 for the CRAC-02 exposure. |
| CRAC-02 offline | HOLD | 34 | 61 kW uncooled. B4 throttles in about 7 min, B1 in about 12. |
| CRAC-01 offline | CAUTION | 66 | Zone A runs warm through the cross-tie. No throttling. |
| PDU-B offline | HOLD | 50 | All racks single-corded. PDU-A at 89% of its continuous limit. |
| CRAC-02 offline + B4 spike | HOLD | 28 | B4 passes the 35°C trip limit in about 8 min. |

Judging the app? [docs/JUDGE_GUIDE.md](./docs/JUDGE_GUIDE.md) walks through every feature in about twelve minutes.

## Try it in two minutes, no Atlassian site needed

```bash
npm install          # also installs the UI
npm run dev:ui       # http://localhost:5173
```

The page runs the real engine in the browser. A badge in the top bar says `LOCAL PREVIEW`, and nothing pretends to be a live Jira link. Add `?view=widget` to see the Confluence macro.

Things to click:

1. **CRAC-02 offline** in the top bar. The score drops from 94 to 34, CRAC-02 turns red, and the four racks it cools are marked in red.
2. **Inspector**, in the menu on the right, with a Zone B rack selected (click a red hexagon in the Rack inlet card): the thermal runway shows each rack crossing the throttle line.
3. **Deploy gate**, in the same menu: change the target and drag the power slider. Set the target to `ZONE-B` and the expected runtime to 8 hours to see a job blocked by a repair that has not started yet. Try `ZONE-A` at 12 kW (approved) and at 60 kW (blocked, it would remove power redundancy).
4. **Create Jira hold** in the white Ship confidence card, then restore CRAC-02. The gate stays locked for the covered racks until you release the hold.
5. At nominal, the white card names the weakest point. Click it to open **Impact**: the N-1 list already ranks CRAC-02 as the one failure the hall cannot absorb.

## Check everything

```bash
npm run check
```

That runs six things, none of which needs a login:

- **Type check** of the app and the tests.
- **93 tests.** 34 cover the engine and the graph mapping, including a run of every advisory object through the Teamwork Graph SDK's own validator. 59 run the real resolver, tools and connector against an in-memory Atlassian site (`tests/fakes`), so seeding, holds, the issue panel, the pipeline gate and graph sync are exercised end to end, including the cases where Jira, Confluence or Teamwork Graph say no.
- **Manifest validator.** Checks `manifest.yml` against the official schema shipped in `@forge/manifest` and confirms every function, action and handler reference resolves.
- **Bundle check.** Bundles each backend handler for Node 22 and confirms the exports the manifest names exist.
- **UI build.**
- **Forge lint.** Atlassian's own client-side lint rules from `@forge/lint`, run without a login. It parses every backend source file and catches manifest rules the schema does not express (it found three function keys over the 23 character limit). It also checks that every Jira and Confluence call in the code has its scope in the manifest: with a scope removed it names the call and the missing scope. It fails if it could not parse the files, so it cannot pass without having looked. The server-side half of `forge lint` still needs a login.

`npm run bench` times the engine. On a laptop a full blast radius with the N-1 ranking takes about 0.16 ms and a gate decision about 0.36 ms.

## Install on your own site

The quickest way to try the real app is the [installation link](https://developer.atlassian.com/console/install/c4855a9d-77f8-48df-93e3-76da16360ef0?signature=AYABeKNmyoLuczfzYzGLf%2FpzerIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBt2cUuCWU5xH744HDqMOF1wAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJmB5rSrZ%2BLBKdbbLQIBEIA7e%2BgwPlDqnKWPwYyrU4zZdvrZG34jqLPaNIkIQHvrsCMo7%2B3kQmeUhwtiXRtpxVwqQJxN5zoBrvHv3UUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFet32kIM8SJIuuUrQJkIycAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMJwc64uPoz46CKH6UAgEQgDtGj823Gyix0bqYoOrPd7CAuWgxQhq8nm35I7iTYyzV0nDmKoQXDkqMq3elhkkdO3QwhCa8hBknvrmmWgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbs2Htz3IuJ2T80Q5TZ6i7QAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzOOwo3dYOroFXGdtQCARCAO7F8xkoZ%2FrBObMHLTunwytZvU4xIq%2F5kPcip9Z2LTVdlb1yC4thnVAs0EqEL3LKkVEt5tEm7vKZiTjnjAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHE7moXeOacuqJkkmNYRgSf%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKIP%2BTtujXkW11l4Hs7aAhISmlfuKtkTkrHsv1x%2BFo3QjaQIm66Z3%2BnGUdV7bWLMjofEnb3BdAAfOX13QIT8%2B7jNUg%3D&product=jira&product=confluence). Click **Get app**, choose your site, tick **Confluence** under the additional apps, click **Install**, then follow the [judge test guide](./docs/JUDGE_GUIDE.md).

## Deploy to an Atlassian site

You need a free [Atlassian developer site](https://developer.atlassian.com/platform/forge/getting-started/) with Jira and Confluence.

The short way is two commands. They run the Forge CLI under Node 22 through `npx`, so the Node on your machine does not matter:

```bash
npm run forge -- login                          # once, with your Atlassian API token
npm run deploy -- your-site.atlassian.net       # check, register, lint, deploy, install on Jira and Confluence
```

`npm run deploy` stops at the first step that fails and skips `forge register` if the app already has an id. The same steps by hand:

```bash
npm install -g @forge/cli      # 13.3.0 or newer for rovo:mcp. Needs Node 22.23.4+, 24.22.1+ or 26.12.1+
forge login
forge register RackTwin        # writes your app id into manifest.yml
forge lint                     # the full lint, including the server-side rules
npm run check
forge deploy
forge install --product jira
forge install --product confluence   # connects Confluence to the same installation
```

Then, in order:

1. **Jira.** Open a project, then the **RackTwin Command Center** tab at the top of the project. Click **Seed demo data**. This creates four real Jira issues and two Confluence runbook pages, and every link in RackTwin now opens them.
2. **Rovo.** Open Rovo Chat, choose **RackTwin Commander**, and use a conversation starter.
3. **Confluence.** Edit a page, type `/RackTwin`, insert **RackTwin Facility Status**.
4. **Teamwork Graph.** In Atlassian Administration, go to Apps, Sites, your site, Connected apps, View app details on RackTwin, Connections, and connect the connector. RackTwin ingests the advisories as soon as the connection is created. Until then the UI says "not connected" instead of claiming a sync.
5. **MCP.** In the same admin screen, turn on the tools under Tools. Then follow [SKILL.md](./SKILL.md).
6. **Issue panel.** Open one of the seeded issues, click the apps button under the issue title and choose **RackTwin impact**. The panel then stays on the issue view.
7. **Pipelines.** In the Command Center, open **Agents** in the menu on the right and click **Create pipeline token**. Copy the URL and token into your CI secrets and use a file from [examples/](./examples).

### Two things to know before the first deploy

- **Connector icons.** `graph:connector` needs public HTTPS icon URLs. The manifest points at `raw.githubusercontent.com/samadon1/racktwin/main/static/assets/`, so the repository has to be pushed and public first.
- **`app.rovo` metadata.** Atlassian's docs say apps with a `rovo:mcp` module must declare `app.rovo` (`tag`, `description`, `keywords`) from 5 January 2027. The schema in the current `@forge/manifest` (13.9.1) does not accept that block yet, so it is left out. If `forge lint` asks for it, add:

  ```yaml
  app:
    rovo:
      tag: racktwin
      description: Deployment gate that checks data center cooling and power before workloads ship.
      keywords: [datacenter, deploy-gate, cooling, power]
  ```

## Who can do what

Anyone who can see the page can read the hall, run what-ifs and use the gate. Placing a hold from the Command Center or through the agent only ever closes the gate and creates its own Jira issue, so it needs nothing more. Everything that could reopen the gate or change its answer is checked against the caller's own Jira permissions, in the UI and in the agent tools alike:

| Action | Needs |
| --- | --- |
| Fault injection, presets, reset, seeding, graph sync | Admin of the project the hall was seeded in. Before seeding, a Jira admin. Being admin of some other project never counts. |
| Placing a hold from an issue's panel | Edit rights on that issue |
| Releasing a hold | Edit rights on the hold issue, or a Jira admin |
| Creating or revoking the pipeline token | Jira admin |

The app's own identity is used for one thing only: creating a hold issue in the hall's own project when a tool is called over MCP before the user has granted consent, which is the case Atlassian recommends it for. It is never used for a project the caller names, to comment, to read an issue, to release a hold, or after Jira has refused the user.

One issue is one hold. A hold cannot be replaced through its own issue, so nobody can swap a hold on a cooling unit for a narrower one on a single rack.

Each hold is stored under its own key, and the store refuses a second hold under the same issue key. Placing or releasing one is a single write, so nothing else that saves the hall (a fault toggle, a seed, a graph sync) can drop a hold or bring a released one back. The rest of the hall is one record; slow operations do their network calls first and apply their change to a freshly loaded copy.

## Data and privacy

The pipeline gate is a public URL, so it checks a bearer token itself. The token is shown once, only its SHA-256 hash is stored, and the endpoint can only answer the gate question. Only a Jira administrator can create, rotate or revoke the token.

RackTwin stores facility state in Forge storage and sends only hardware advisories to Teamwork Graph. It ingests no personal data, email, calendar, HR, health or financial records. Graph objects carry no user references. Disconnecting the connector stops ingestion, and Atlassian removes the connection's data. The full policy is in [docs/PRIVACY.md](./docs/PRIVACY.md).

## Layout

```text
manifest.yml               Forge modules and scopes
SKILL.md                   Agent skill for the MCP deployment gate
src/
  simulation.ts            The engine: heat balance, load flow, thermal timing, N-1, the gate
  scenarios.ts             Pure state changes: presets, holds, reset
  topology.ts              The HALL-AI-01 demo hall
  issueImpact.ts           What one Jira issue means for the hall (the issue panel)
  pipelineGate.ts          The HTTPS gate for CI, with its token handling
  holds.ts                 Hold creation and release, with their permission checks
  actions.ts               The five tools shared by the Rovo agent and the MCP server
  index.ts                 Resolver for the Custom UI
  atlassian.ts             Jira and Confluence: seeding, holds, comments
  twgConnector.ts          Teamwork Graph connector lifecycle and ingestion
  storage.ts               Forge key-value storage
static/dashboard/          React Custom UI. Imports the engine from src/ directly
tests/                     93 tests. tests/fakes is an in-memory Atlassian site for the handler tests
scripts/                   Manifest validator, Forge lint, bundle check, engine benchmark
examples/                  GitHub Actions and Bitbucket Pipelines steps that call the gate
docs/                      Judge test guide, Devpost writeup, privacy policy, architecture diagram
```

The UI and the backend import the same engine source, so the preview in a browser and the app in Jira cannot drift apart.

## License

MIT. See [LICENSE](./LICENSE).
