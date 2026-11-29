# Demo video script

Target length 4:30. Hard limit 5:00. Record at 1920x1080 with the browser zoomed so the score is readable on a phone.

Before recording: site seeded, hall at Nominal, no holds, Rovo Chat open in a second tab, a terminal with Claude Code connected to the RackTwin MCP server in a third, and one seeded Confluence runbook with the status card inserted in a fourth.

| Time | On screen | Voiceover |
| --- | --- | --- |
| 0:00 | Black, then the hall at Nominal, slow orbit. | In an AI data center, the people who fix the cooling and the people who ship the workloads use different tools. Neither sees what the other is about to do. |
| 0:15 | Jira issue: CRAC-02 pump seal replacement. Cut to a release issue for LLM-Cluster-v4.2. | A technician schedules a pump repair in Jira. The same afternoon, a pipeline schedules a training job onto the racks that pump is cooling. Ten minutes later the GPUs throttle. |
| 0:32 | Title card: RackTwin. A deployment gate that knows what the building is doing. | RackTwin puts the hall and the work in one model, inside Jira and Confluence. |
| 0:40 | Command Center at Nominal. Point at the score, then the weakest point beside it. | This is a live twin of the hall. Ship Confidence is 94, and RackTwin is already telling us why it is not 100. It has tested every single failure, and one of them, CRAC-02, is the one this hall cannot absorb. |
| 1:00 | Click CRAC-02 offline. Let the red spread. Hover the racks. | So let's take it offline. Zone B loses 61 kilowatts of cooling. Every rack now shows its projected temperature and how long it has. Rack B4 throttles in seven minutes. |
| 1:20 | Score ledger, then the Inspector thermal runway. | None of this is a language model guessing. It is a heat balance and a load flow, and every point taken off the score is listed with its reason. This chart is each rack's path to the throttle line. |
| 1:40 | Impact panel: blockers, Jira issues, runbooks. Click through to the real Jira issue and the Confluence page. | The blast radius does not stop at the hardware. It reaches the release that targets these racks and the runbook that tells the technician what to do. |
| 1:52 | Open the CRAC-02 pump repair issue in Jira. Show the RackTwin impact panel. | And the technician does not have to open RackTwin to learn this. The repair issue itself says what starting the work now would do. |
| 2:00 | Create Jira hold. Show the new issue. Click Nominal. Deploy gate panel, target RACK-B4: still HOLD. | One click creates a hold in Jira and locks the gate for exactly the racks that depend on this unit. Even after the unit is back, the gate stays shut until a person releases the hold. |
| 2:25 | Rovo Chat. Ask: Is it safe to deploy LLM-Cluster-v4.2 onto RACK-B4? Show the answer with the hold cited. | The same gate is a Rovo agent. It answers only from tool results, so its numbers match the screen you just saw. |
| 2:50 | Terminal. Ask Claude Code to deploy the workload. It calls verify-deployment-window, gets HOLD_DEPLOY, and stops. | And it is an MCP server. Here a coding agent is asked to deploy. Its skill file tells it to check RackTwin first. It gets hold deploy, with the Jira issue that explains why, and it stops. |
| 3:20 | Back in Jira. Release the hold. Show the comment on the issue. In the terminal, ask again: SHIP. | Release the hold, and the same agent gets a ship. |
| 3:40 | Confluence runbook with the live status card. | In Confluence, the runbook carries the hall's live status, so the person about to close a valve sees the real state first. |
| 3:55 | Admin: connector connected. Impact panel showing advisories ingested. | Hardware advisories from the DCIM system go into Teamwork Graph as work items and documents, next to the issues and pages they affect. An open advisory on a rack turns a ship into a caution. |
| 4:15 | Architecture diagram, three seconds. Then the hall at Nominal. | One engine, five tools, four ways in. People, agents and pipelines all get the same answer. |
| 4:25 | End card: RackTwin, repository URL. | RackTwin. Build with context. Ship with confidence. |

## Notes for the recording

- Say the numbers that are on screen. If the build changes them, change the script.
- The MCP segment is the one no other entry will have. Do not cut it for time; cut the Confluence segment first.
- The pipeline gate is not in the script. If there is time to spare, show the `curl` call returning HOLD_DEPLOY right after the coding agent segment.
- Keep the cursor still while the voiceover makes a point.
