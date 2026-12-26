# DCA scheduled-work consolidation

This change is limited to the six scheduled functions. The canonical production
site (`dcacleaningfirm`, site ID `6905ad23-aaa9-4710-af39-cac89636bb92`) keeps
the same schedules and business logic. The two explicitly identified secondary
projects skip scheduled business work using the platform-provided site ID,
before loading any database/provider workload. Missing/unknown IDs retain the
prior behavior. Public routes, staff login, forms, payment callbacks,
Command Center and all data remain untouched.

## Evidence and rollout

- Dec 26: each secondary project showed over 4,000 invocations of the six
  schedules in roughly 42h. Their last six days' function rankings contained
  these six scheduled functions only. Recent refund logs explicitly show
  missing Clover API credentials on both; recent revenue-follow-up logs show
  zero candidates and zero notifications. This is not a claim that historical
  records or inactive paths are absent.
- The 24h database dashboards showed 22.2 GB-hours for primary, 22.1 for
  dcacleaningsolutions and 11.3 for idyllic-lollipop-74a59c. Billing period
  database compute was 5,387.6 of 6,601.9 credits. Potential savings depend on
  actual post-change DB sleep; no promised dollar amount.
- Verify owner authorization for production publishing. Verify the exact main
  commit and the three deploy states. Do not delete, disconnect, change
  database configuration, redirect legacy hosts, disable auto-recharge, change
  credentials, or run a real customer charge or message.
- Verify canonical public homepage/booking/promotions, signed-out private
  manager/Command Center endpoints and scheduled logs. Alternate hosts'
  public routes remain available. Use the next genuine scheduled invocations
  to verify the skip message from revenue-followup and continued canonical
  work; compare 24–48h database compute and credit usage, not merely HTTP status.
- If a legacy scheduled workflow is discovered, revert this change to restore
  its previous behavior. Keep all databases and snapshots intact. Audit legacy
  dependencies and data before any separate retirement proposal.

## Local verification

`npm test` runs the existing suite plus guard unit and source checks.
`node tools/verify-scheduled-site-guard.mjs` bundles the six real entrypoints
with synthetic credentials and throwing database/provider stubs, proves
both secondary identities skip before accessing the workload and the primary
reaches the mocked work. No provider or production database is contacted.
