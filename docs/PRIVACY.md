# RackTwin privacy policy

Last updated: 29 November 2026

RackTwin is a Forge app that runs entirely on Atlassian's platform. It has no servers of its own and sends nothing outside Atlassian.

## What RackTwin stores

RackTwin keeps its own data in Forge storage, inside the Atlassian site it is installed on:

- The state of the modelled hall: racks, cooling units, power buses and their status.
- Maintenance holds: the Jira issue key, the unit, the racks covered and the time the hold was placed.
- A hash of the pipeline token, if an administrator creates one. The token itself is never stored.
- The keys and links of the demo Jira issues and Confluence pages it created when seeded.

RackTwin does not store names, email addresses, Atlassian account ids or any other personal data.

## What RackTwin reads and writes in your site

- Jira: it reads issues to work out which unit or rack they concern, creates hold and demo issues, and adds comments when a hold is placed or released.
- Confluence: it creates two demo runbook pages when seeded and shows a status card where the macro is placed.
- Teamwork Graph: if an administrator connects the connector, it writes hardware advisories as work items and documents. These contain no personal data.

Every request made on a person's behalf is checked against that person's own Jira permissions.

## Sharing

RackTwin shares no data with third parties and makes no calls to services outside Atlassian.

## Removing your data

Uninstalling the app removes its Forge storage. Jira issues and Confluence pages it created stay in your site and can be deleted there. Teamwork Graph objects are removed by disconnecting the connector in Atlassian Administration.

## Contact

Questions and requests: https://github.com/samadon1/racktwin/issues
