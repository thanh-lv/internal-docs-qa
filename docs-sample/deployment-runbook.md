team: engineering
# Production deployment runbook

This is sample content for the demo. Acme Software is a fictional company.

## Before deploying
Every change must be merged through a pull request with one approval and a green CI pipeline. Database migrations must be backward compatible so the previous release can still run.

## Deploy window
Production deploys happen Monday to Thursday between 09:00 and 16:00. No deploys on Friday afternoon or before public holidays, except hotfixes approved by the tech lead.

## Rollback
If error rates rise above 2% or p95 latency doubles within 15 minutes of a deploy, roll back immediately by redeploying the previous release tag from the CI dashboard. Then open an incident ticket and write a postmortem within 3 working days.

## On-call
The on-call engineer must acknowledge a production alert within 15 minutes, day or night, during their on-call week.
