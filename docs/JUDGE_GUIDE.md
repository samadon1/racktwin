# Judge test guide

Twelve minutes, start to finish. Each step says what to do and what you should see.

You need a site with Jira and Confluence, at least one Jira project and one Confluence space. Rovo needs to be on for step 6. Every other step works without it.

No site to hand? `npm install && npm run dev:ui` runs the same UI and the same engine in a browser, with a `LOCAL PREVIEW` badge. Steps 2 to 4 work there unchanged.

Do the walkthrough as a Jira admin: seeding needs it, and after seeding the hall belongs to the project you seeded it in. Anyone who is not an admin of that project sees the Command Center as view only: they can read it and use the gate, but cannot inject faults or reset.

## 1. Install

Use the [installation link](https://developer.atlassian.com/console/install/c4855a9d-77f8-48df-93e3-76da16360ef0?signature=AYABeKNmyoLuczfzYzGLf%2FpzerIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBt2cUuCWU5xH744HDqMOF1wAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJmB5rSrZ%2BLBKdbbLQIBEIA7e%2BgwPlDqnKWPwYyrU4zZdvrZG34jqLPaNIkIQHvrsCMo7%2B3kQmeUhwtiXRtpxVwqQJxN5zoBrvHv3UUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFet32kIM8SJIuuUrQJkIycAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMJwc64uPoz46CKH6UAgEQgDtGj823Gyix0bqYoOrPd7CAuWgxQhq8nm35I7iTYyzV0nDmKoQXDkqMq3elhkkdO3QwhCa8hBknvrmmWgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbs2Htz3IuJ2T80Q5TZ6i7QAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzOOwo3dYOroFXGdtQCARCAO7F8xkoZ%2FrBObMHLTunwytZvU4xIq%2F5kPcip9Z2LTVdlb1yC4thnVAs0EqEL3LKkVEt5tEm7vKZiTjnjAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHE7moXeOacuqJkkmNYRgSf%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKIP%2BTtujXkW11l4Hs7aAhISmlfuKtkTkrHsv1x%2BFo3QjaQIm66Z3%2BnGUdV7bWLMjofEnb3BdAAfOX13QIT8%2B7jNUg%3D&product=jira&product=confluence). Click **Get app** and choose your site. The app installs on Jira. Under "additional Atlassian apps", **tick Confluence** as well, then click **Install**. Jira and Confluence then share one installation and one store, which is what lets the Confluence status card follow the hall. The scopes it asks for: RackTwin reads and writes Jira issues, creates Confluence pages, and uses Forge storage and Teamwork Graph.

## 2. Open the Command Center and seed it

Open any Jira project, then the **RackTwin Command Center** tab in the row of tabs at the top of the project (next to Board, Timeline and Reports).

You should see a 3D hall with eight racks, three cooling units and two power buses, a Ship Confidence of **94** and a **CLEAR TO SHIP** badge. The badge in the top bar says `LIVE · NOT SEEDED`.

Click **Seed demo data**. In a few seconds the badge changes to `LIVE` with your project key. RackTwin has created four Jira issues in that project and two runbook pages in your first Confluence space. Every issue and runbook link in the app now opens the real thing. Clicking the button again creates nothing.

## 3. Break something

Click **CRAC-02 offline** in the top bar.

- The score drops from 94 to **34** and the verdict becomes **HOLD DEPLOY**.
- CRAC-02 turns red on the model, and the four racks it cools are marked in red. The Rack inlet card shows each rack's projected temperature as a hexagon and the time to the first throttle: RACK-B4, in about 7 minutes. Hover a rack on the model for its own figures.
- The white Ship confidence card lists each deduction beside the score.
- **Impact**, in the menu on the right, lists the blockers, then the Jira issues and runbooks in the blast radius.

Go back and open **Inspector** with a Zone B rack selected (click one of the red hexagons). The thermal runway chart shows each rack's temperature curve crossing the 30°C throttle line.

Click **Nominal**. The white card now names the weakest point; click it to open Impact again. Under "If one more thing fails", CRAC-02 is already ranked as the one failure the hall cannot absorb. RackTwin found it before anything broke.

## 4. Use the gate and a hold

Open **Deploy gate** from the menu on the right.

1. Target `ZONE-A`, 12 kW: **CLEAR TO SHIP**.
2. Drag the power slider to 60 kW: **HOLD DEPLOY**. With that much extra load, one power bus could no longer carry the hall alone, so power redundancy would be gone.
3. Set the target to `ZONE-B`, power back to 12 kW, and **Expected runtime** to 8 hours: **HOLD DEPLOY**. Nothing is broken, but the CRAC-02 pump repair is planned six hours from now and the job would still be running. At 4 hours the same job is not blocked: it gets only a caution about the open advisories on Zone B. Set the runtime back to "Right now only".
4. Click **CRAC-02 offline**, then **Create Jira hold** in the white card. A real Jira issue is created and the hold appears in that card.
5. Click **Nominal** to restore CRAC-02. Set the gate target to `RACK-B4`. It still says **HOLD DEPLOY**, because the hold covers that rack until someone releases it.
6. Click **Release** on the hold in the white card. The gate reopens, and the Jira issue has a new comment saying so.

## 5. Look at an issue

Open the seeded issue "CRAC-02 coolant pump seal replacement" in Jira. The first time, Jira keeps app panels behind a button: click the **apps** button (the small grid icon beside the + under the issue title) and choose **RackTwin impact**. The panel on the issue says what starting that work now would do: score 34, four racks, and the minutes each has before it throttles.

Click **Hold deployments while CRAC-02 is worked on**. The issue itself becomes the hold: no second issue is created, a comment is added, and the gate locks for Zone B. Click **Release hold** to undo it.

Open the seeded release issue for LLM-Cluster-v4.2. Its panel shows the deploy gate for the racks the release targets. Take CRAC-02 offline in the Command Center, reload the issue, and the panel changes to **HOLD DEPLOY**.

Any other issue works too if its summary names a unit, bus or rack, for example "Replace filter on CRAC-01".

## 6. Ask the agent

Open Rovo Chat, choose **RackTwin Commander**, and try:

- "What happens if we take CRAC-02 offline for maintenance right now?"
- "Is it safe to deploy LLM-Cluster-v4.2 onto RACK-B4?"
- "What is the weakest single point of failure in the hall?"

Every number in the answer comes from a tool call, and matches what the Command Center shows. Ask it to create a maintenance hold and it will ask you to confirm before it writes to Jira.

## 7. Call it from a coding agent

In Atlassian Administration, go to **Apps**, **Sites**, your site, **Connected apps**, then **View app details** on RackTwin. At the bottom of the **Details** tab, under Tools, click **Enable tools**. The **Agents** panel in the Command Center (menu on the right) shows the exact command, for example:

```bash
claude mcp add --transport http racktwin https://mcp.atlassian.com/forge/<appId>
```

Sign in when asked. If the client says the app "is not allowed to expose its tools over the external MCP endpoint", that is a known Forge preview issue for apps connected to both Jira and Confluence: on the **Connections** tab disconnect Confluence, switch the tools off and on again on the **Details** tab, then reconnect Confluence. Then tell the agent: "Check RackTwin before deploying LLM-Cluster-v4.2 to RACK-B4." With CRAC-02 offline or a hold in place it gets `HOLD_DEPLOY` and stops. [SKILL.md](../SKILL.md) is the skill file that teaches an agent to treat the answer as a hard gate.

## 8. Call it from a pipeline

In the **Agents** panel, under Pipelines, click **Create pipeline token** (you need to be a Jira administrator). The panel shows a ready `curl` command with the URL and the token. Run it in a terminal: you get the verdict as JSON, the same one the gate tab shows. Run it without the token and you get a 401 with `safeToDeploy: false`.

[examples/](../examples) has a GitHub Actions job and a Bitbucket Pipelines step that fail the build unless the answer is SHIP.

## 9. See it in Confluence

Edit any page, type `/RackTwin`, and insert **RackTwin Facility Status**. The card shows the same score and verdict as Jira, and changes when you inject a fault there. Open one of the seeded runbook pages to see where it belongs.

## 10. Teamwork Graph

On the same RackTwin page in Atlassian Administration, open the **Connections** tab, click **Connect** beside RackTwin DCIM Advisories, then **Install**. RackTwin ingests its DCIM advisories as work items and documents as soon as the connection exists. Back in the Command Center, the Teamwork Graph line in the Impact panel changes from "not connected" to connected, and each advisory is marked as ingested.

Until a connection exists the app says "not connected". It never claims a sync it did not do.

## If something looks wrong

- **Seeding reports skipped items.** The notice says which and why. No Confluence space yet is the usual cause: create one and seed again.
- **A hold says "Jira refused the issue".** The gate is still locked. The message carries Jira's reason, usually a required custom field on that project's issue type.
- **Reset** in the top bar clears faults and holds. It keeps the seeded issues and the graph connection.
