# Apps Script operating contract

The October 4 deployment keeps existing URLs: Lead Database Version 9, master audit Version 5, outreach intake Version 4. Consult the canonical audit handoff for deployment IDs and remaining Vercel producer verification. These are deployment/source checks, not proof that a real event was processed.

## Payment evidence and approved scope

The Vercel Stripe handler submits `record_payment` after signature and paid-state validation. The resource ID, not event ID alone, deduplicates overlapping events. An invoice is not acceptance of a product. Payment records go into the existing Event Log; legacy activation and automatic onboarding sends are disabled.

Script Property `PLG_APPROVED_SCOPES` is a JSON object keyed by `scopeId@scopeVersion`. An entry requires `approved: true`, `capacityConfirmed: true`, exact `clientId`, `email`, `productId`, `approvalReference`, `engagementType` (`one_time`, `recurring`, `existing_client`), `name`, and explicit nonempty `deliverables` and `inputs` arrays. Obtain these from the actual accepted scope and owner-confirmed capacity. Never derive them from amount or seed fictional production entries. Stripe metadata must match the approved entry.

`runOnboardingSequence` prepares at most three unsent drafts per Chicago day. Existing-client and subscription-renewal events do not restart onboarding. The Event Log stores draft identity and intent before draft creation; an interrupted intent requires review rather than an automatic retry. Gmail drafts are not delivered work or Sent touches.

## Retry and interruption review

- `payment:<resourceId>` records financial evidence and review requirements; conflicting amounts/currency/email fail review.
- `onboarding-draft:<client/scope identity>` records creation intent and draft IDs. Before resolving an interrupted intent, inspect Gmail Drafts and the full related thread. Never reset the journal just to force another draft.
- `audit:<submissionId>` records creation intent and document/draft IDs. A CREATED entry returns the original artifact. An interrupted entry requires locating the existing Drive copy before reconciliation. Generated documents are research-pending templates, not completed audits.
- Do not mark Active, acceptance, paid, fulfillment or delivery from draft creation alone.

## Deployment and recovery

Deploy reviewed changes onto existing deployment IDs after comparing current source and preserving unrelated changes. Keep manifest/permissions unchanged. Verify source read-back and deployment version, then verify the producer contract; HEAD updates alone do not update a versioned web app.

The outreach intake endpoint remains for its Cloudflare caller, but legacy scheduler and send helpers are disabled. Use the canonical evidence-led outreach workflow; Adam sends manually.

Weekly Report and Job Finder are recoverably trashed, with source backups preserved. Old Stripe canary and CiboloWatch form endpoints remain pending external caller/historical link proof. Never empty Trash as part of routine cleanup.
