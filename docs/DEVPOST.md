# Devpost submission draft

Everything here is ready to paste.

- Install link: https://developer.atlassian.com/console/install/c4855a9d-77f8-48df-93e3-76da16360ef0?signature=AYABeKNmyoLuczfzYzGLf%2FpzerIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBt2cUuCWU5xH744HDqMOF1wAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJmB5rSrZ%2BLBKdbbLQIBEIA7e%2BgwPlDqnKWPwYyrU4zZdvrZG34jqLPaNIkIQHvrsCMo7%2B3kQmeUhwtiXRtpxVwqQJxN5zoBrvHv3UUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFet32kIM8SJIuuUrQJkIycAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMJwc64uPoz46CKH6UAgEQgDtGj823Gyix0bqYoOrPd7CAuWgxQhq8nm35I7iTYyzV0nDmKoQXDkqMq3elhkkdO3QwhCa8hBknvrmmWgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbs2Htz3IuJ2T80Q5TZ6i7QAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzOOwo3dYOroFXGdtQCARCAO7F8xkoZ%2FrBObMHLTunwytZvU4xIq%2F5kPcip9Z2LTVdlb1yC4thnVAs0EqEL3LKkVEt5tEm7vKZiTjnjAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHE7moXeOacuqJkkmNYRgSf%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKIP%2BTtujXkW11l4Hs7aAhISmlfuKtkTkrHsv1x%2BFo3QjaQIm66Z3%2BnGUdV7bWLMjofEnb3BdAAfOX13QIT8%2B7jNUg%3D&product=jira&product=confluence
- Video: https://www.youtube.com/watch?v=lgQ8H6YAN5M
- Repository: https://github.com/samadon1/racktwin
- Category: Apps for Specialized Industries
- Bonus prize: Best apps with Teamwork Graph integration (the form allows one)

## Tagline

A live 3D twin of your AI data center inside Jira. It stops people, Rovo agents and CI pipelines from deploying onto racks that maintenance is about to take the cooling from.

## At a glance

**RackTwin is a deployment gate that knows what the building is doing.** It is a complete, installable Forge app that puts a live 3D twin of a data center hall inside Jira and Confluence, and gives people, Rovo agents, coding agents and CI pipelines one shared answer to one question: is it safe to deploy this, here, right now?

- **Live today.** Deployed to production and installable from the link in this submission. The video shows the real app, with no mockups.
- **Eight Forge module types, twelve modules, one engine.** Jira project page, Jira issue panel, Confluence macro, Rovo agent, Atlassian MCP server, five shared actions, a web trigger for pipelines, and a Teamwork Graph connector.
- **Real work in real products.** It creates and releases real Jira issues, writes real Confluence pages, and ingests real objects into Teamwork Graph.
- **Not a wrapper and not a script.** A deterministic physics engine computes every number: heat balance, thermal runway, power load flow and N-1 failure analysis. Take any unit out of service, in any combination, and the hall is recomputed.
- **Built like a product.** 93 automated tests, sub-millisecond decisions, permission checks on every action that could reopen the gate, no personal data stored and no outside network calls.

| Judging criterion | Where RackTwin delivers |
| --- | --- |
| Technological implementation | A physics engine with N-1 analysis, 12 Forge modules sharing one set of functions, a hand-written WebGL2 renderer, 93 tests, a gate that fails closed |
| Design | One coherent product across five surfaces: Jira project page, Jira issue, Confluence page, agent chat and CI pipeline. Same verdict everywhere |
| Potential impact | Prevents the most expensive kind of outage, thermal shutdown of GPU racks, at the moment it is cheapest to prevent: before the deploy |
| Innovation | The physical state of a building becomes a deploy gate that an AI agent must pass, inside the tools both teams already use |
| Presentation | A 2:49 video of the real production app, a twelve minute judge guide, and a public repository anyone can run in two minutes |

## Inspiration

A modern GPU rack draws around 45 kW and is cooled by liquid. If its cooling loop stops, it has minutes before the GPUs slow themselves down to survive, and a few more before they shut off. Minutes, not hours.

The people who maintain those loops plan their work in Jira and follow OEM procedures in Confluence. The people who ship workloads onto those racks, and now their coding agents, work from a different set of tools. So a pump repair and a training rollout can land on the same racks in the same hour, and nobody finds out until the temperature alarms go off. Nobody made a mistake. The two halves of the picture were just never in one place.

The cost of that gap is not small. In Uptime Institute's 2026 outage analysis, 57% of operators said their most recent major outage cost more than $100,000, and one in five said it cost more than $1 million. And the gap is about to get wider: AI agents now trigger deployments on their own, and an agent has no idea a technician is about to close a valve.

Atlassian already holds both halves. RackTwin joins them.

## What it does

RackTwin models a data center hall next to the Jira and Confluence work tied to it, and answers one question for people and agents alike: is it safe to deploy this, here, right now?

- **A live 3D twin inside Jira.** Take any cooling unit, power bus or rack out of service and watch the effect reach the racks that depend on it, then the releases and runbooks tied to those racks.
- **Real numbers.** For every rack: projected inlet temperature, and minutes until it throttles and until it trips. For every power bus: load against its continuous limit.
- **It finds the weak point first.** RackTwin tests every single failure all the time. In the demo hall it names the one cooling unit the hall cannot afford to lose, before anyone touches it. That unit is the one Jira has scheduled for a pump repair.
- **A score you can audit.** Ship Confidence starts at 100. Every point taken off is listed with its reason. Nothing is a black box.
- **It looks ahead.** Tell the gate how long a job will run and it checks planned maintenance inside that time. A training job that is safe to start now is blocked if the pump repair begins while it would still be running.
- **Holds that hold.** One click creates a real Jira issue and locks the gate for exactly the racks that depend on the affected unit. The gate stays locked after the hardware is back, until a person releases the hold.
- **The answer on the issue.** The pump repair issue itself shows what starting that work now would do to the hall. A release issue shows whether it may ship.
- **The same gate for agents.** A Rovo agent and an Atlassian MCP server expose the same five tools from the same functions. A coding agent asked to deploy gets `HOLD_DEPLOY`, the reason, and the Jira issue, and stops.
- **And for pipelines.** A CI job with no way to sign in can call the gate over HTTPS with a token. The repository has ready steps for GitHub Actions and Bitbucket Pipelines.
- **Live status in the runbook.** A Confluence macro puts the hall's current state on the page a technician is following, with a warning before the valve is closed.
- **Advisories in Teamwork Graph.** Hardware advisories are ingested as work items and documents. An open advisory on a rack turns a SHIP into a CAUTION.

## Who it is for

- **Facilities technicians**, who see what their maintenance will break before they start it, on the Jira issue and the Confluence runbook they already have open.
- **Platform and ML infrastructure teams**, who get a clear verdict with reasons before a rollout, and a hold they can trust.
- **AI agents and pipelines**, which get one tool to call and one word to act on.

## How we built it

![Architecture](https://raw.githubusercontent.com/samadon1/racktwin/main/docs/media/architecture.png)

**Forge, end to end.** `jira:projectPage` for the Command Center, `jira:issuePanel` for the impact panel on each issue, `macro` for the Confluence status card, `rovo:agent` for RackTwin Commander, `rovo:mcp` for outside agents, five `action` modules shared by both, `webtrigger` for the pipeline gate, and `graph:connector` for advisories. State lives in Forge storage. There is no outside backend, no outside network call, and no personal data stored. The app needs only Jira and Confluence.

**The engine.** A deterministic model in TypeScript with no dependencies:

- Heat balance per cooling zone. Cooling units are allocated to the zones they can reach, with a cap on how much one unit can send across a cross-tie.
- A first-order thermal response, which turns "61 kW with no cooling path" into "RACK-B4 throttles in 7 minutes".
- Load flow per power bus against an 80% continuous limit.
- N-1 analysis: the model is re-run for the loss of each component and the results ranked.
- A gate that adds the proposed workload, re-runs everything, and fails closed. A target it does not know is a HOLD, never a SHIP.

**No language model produces any number.** Rovo does the talking and the engine does the deciding, and the agent's prompt forbids it from stating a figure that did not come from a tool result. That is what makes the verdict safe to automate against.

**A 3D twin with no 3D library.** The hall is drawn by a WebGL2 engine written for this app, with its own mesh builder and shaders, so the whole UI ships in about 130 kB gzipped and loads fast inside a Forge iframe.

**One UI, two homes.** The same React app runs inside Forge and as a plain web page with the engine running in the browser. Anyone can try the app in two minutes without an Atlassian site.

## Proof that it works

| | |
| --- | --- |
| Production install | Live on an Atlassian site, installable from the link in this submission |
| Verified on the live site | Command Center in Jira, seeding of real issues and runbooks, fault scenarios, hold created and released as real Jira issues, impact panel on the issue, status card in Confluence, Teamwork Graph connector connected with three advisories ingested, MCP tools enabled |
| Fresh install from the link | Installed on a second, brand new Atlassian site through the installation link, exactly as a judge would. Install, seeding of real issues, fault, hold created and released as a real Jira issue, the issue panel, and the Confluence status card following a fault set in Jira all worked first time |
| A real coding agent, live | Claude Code, connected through Atlassian MCP, asked the production gate before deploying 12 kW onto RACK-B4 during the CRAC-02 fault. It got `HOLD_DEPLOY` with the reasons and the real Jira issue keys, and refused to deploy |
| The pipeline gate, live | One HTTPS POST with a bearer token to the production gate returned `CAUTION` for 12 kW on RACK-B4, citing the two open hardware advisories. With no token or a wrong one it answers 401 and `HOLD_DEPLOY` |
| One state on every surface | With CRAC-02 offline in Jira, the Confluence runbook card on the live site shows 34, HOLD DEPLOY and "Do not proceed" |
| Automated tests | 93, covering the engine, every tool, seeding, holds, the issue panel, the pipeline gate and graph sync |
| Engine: full blast radius with N-1 ranking | 0.16 ms median |
| Engine: deploy gate decision | 0.36 ms median |
| Demo hall | 8 racks, 284 kW, 3 cooling units, 2 power buses |
| Nominal, CRAC-02 offline, compound fault | 94, 34 and 28 |
| Time from fault to first throttle in the demo | 7 minutes |

Timings are from `npm run bench` on a laptop. The tests run the real handlers against an in-memory Atlassian site, so anyone can run them with no login.

## Challenges we ran into

**Keeping it honest.** An early version showed a redundancy badge the hall had not earned: the total load was more than one power bus could carry, and the screen still said N+1. Fixing the model meant the demo story had to come from the physics. The hall now has exactly one failure it cannot survive, and the score, the gate and the agent all agree on which.

**Two modules in preview.** `rovo:mcp` and `graph:connector` are new and their documentation is still moving. I wrote a validator that checks the manifest against the schema Atlassian ships in `@forge/manifest`, so a bad manifest fails in seconds on a laptop. Several Teamwork Graph rules only showed up on a live site, and each one is now handled and tested.

**One store for two products.** Testing on the live site showed the Confluence card still saying "clear to ship" during a fault injected from Jira. Forge had given the app two installations with two separate stores. Declaring Jira as the required product and Confluence as an optional one in the manifest gives one installation and one store, and the card now follows the hall. It is the bug this app exists to prevent, and finding it took a real site, not a test double.

**Not claiming what did not happen.** Teamwork Graph ingestion needs an admin to connect the connector first. Until then the app says "not connected". Sample Jira links are labelled as samples until the site is seeded. If Jira refuses a hold issue, the gate still locks and the message says why.

**Making the gate hard to open.** Independent reviews of the code found ways to reopen the gate without the right to: anyone who could view one issue could have reset the hall, and an admin of any unrelated project could have done the same from their own project page. Now placing a hold is open to all, because it only closes the gate, and everything that could reopen it is checked against the caller's own Jira permissions.

## Accomplishments that we're proud of

- **The N-1 ranking.** It turns the app from a picture of a failure into a warning before one.
- **A hold that outlives the fault.** Restoring the hardware does not reopen the gate. A person does.
- **The agent and the screen cannot disagree**, because they call the same function.
- **One answer on five surfaces.** Jira project page, Jira issue, Confluence page, agent chat and CI pipeline all show the same verdict from the same engine.
- **A real 3D engine in 130 kB**, written from scratch so it loads fast inside Forge.
- **A gate that fails closed.** Unknown target, missing data or a refused Jira call all end in HOLD, never in a false SHIP.

## What we learned

Agents need gates more than they need dashboards. A coding agent will not look at a 3D hall. It will call one tool and act on one word. Designing that one answer, with its reasons and its links, did more for the product than any screen.

Forge is a strong fit for this kind of app: one manifest gave the same functions to people, to Rovo, to MCP clients and to pipelines, with permissions and storage handled by the platform.

## What's next for RackTwin

- Live telemetry from a DCIM system through Redfish or Modbus in place of the demo hall.
- Planned maintenance windows read straight from Jira issue dates.
- Multiple halls and sites, and a listing on the Atlassian Marketplace.

## Built with

Atlassian Forge, Rovo agents, Atlassian MCP, Teamwork Graph, Jira, Confluence, TypeScript, React, and a hand-written WebGL2 renderer with no graphics library.
