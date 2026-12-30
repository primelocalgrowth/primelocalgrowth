# Apps Script operating contract

One script serves the website: **PLG Lead Database** (`lead-database/`). It records website leads, adds a follow-up to the Scoreboard, stores payment evidence and prepares onboarding drafts. It never sends email.

| File | Job |
|---|---|
| `Code.js` | Web app, lead intake, Scoreboard follow-ups, daily run, setup |
| `PaymentWorkflow.js` | Payment evidence, approved scopes, onboarding drafts |

The Command Center feed is a separate script with its own source in the `command-center` repository.

## Leads and follow-ups

- The website posts a lead, and the script saves it to `PLG Lead Database` before anything else.
- It then adds one row to the Scoreboard's `Follow-ups` tab, due two days later: "Check for a reply and follow up". The Command Center already shows the first reply as due now.
- No row is added when the business or email is already in an open row, or for tests and `@primelocalgrowth.com` addresses.
- If that step fails, the lead is still saved and the daily run tries again for seven days.
- Column G of `Follow-ups` is one array formula for the whole tab. Never write to it.
- `WEBHOOK_KEY` must be set in Script Properties. Without it the web app refuses everything.

## Payment evidence and approved scope

The Vercel Stripe handler submits `record_payment` after signature and paid-state validation. The resource ID, not event ID alone, deduplicates overlapping events. An invoice is not acceptance of a product. Payment records go into the existing Event Log.

Script Property `PLG_APPROVED_SCOPES` is a JSON object keyed by `scopeId@scopeVersion`. An entry requires `approved: true`, `capacityConfirmed: true`, exact `clientId`, `email`, `productId`, `approvalReference`, `engagementType` (`one_time`, `recurring`, `existing_client`), `name`, and explicit nonempty `deliverables` and `inputs` arrays. Obtain these from the actual accepted scope and owner-confirmed capacity. Never derive them from amount or seed fictional production entries. Stripe metadata must match the approved entry.

`runOnboardingSequence` prepares at most three unsent drafts per Chicago day. Existing-client and subscription-renewal events do not restart onboarding. The Event Log stores draft identity and intent before draft creation; an interrupted intent requires review rather than an automatic retry. Gmail drafts are not delivered work or Sent touches.

## Retry and interruption review

- `payment:<resourceId>` records financial evidence and review requirements; conflicting amounts/currency/email fail review.
- `onboarding:<client/scope identity>` records creation intent and draft IDs. Before resolving an interrupted intent, inspect Gmail Drafts and the full related thread. Never reset the journal just to force another draft.
- `followup:<submissionId>` records that a lead already has its follow-up.
- `audit:<submissionId>` rows are history from the retired audit script.
- Do not mark Active, acceptance, paid, fulfillment or delivery from draft creation alone.

## Deployment and recovery

1. Run `healthCheck` in the live project first. Stop if `webhookKeySet` is false: set `WEBHOOK_KEY` to the `key` value in the website's `GOOGLE_SHEETS_WEBHOOK_URL`, or new leads will be refused.
2. Compare the live source with this folder before pushing. Keep the manifest unchanged.
3. Push, then deploy onto the **existing** deployment ID so the web app address stays the same. Pushing alone changes the daily run but not the web app.
4. Run `setupPLGSystem` once. It leaves one trigger and prints a health check: `webhookKeySet` and `followUpsReady` must be true.
5. To roll back, redeploy Version 11 (Dec 5, 2026) on the same deployment ID and restore the previous source from git.

## Retired

Source for the audit generator (`master-audit/`), the outreach sequencer (`outreach-sequencer/`) and the unused Places module is in git history at commit `8e6e4e5`. The site emails the automatic audit itself (`lib/audit-report.js`), and cold outreach has ended. Retired Google projects go to Trash. Never empty Trash as part of routine cleanup.
