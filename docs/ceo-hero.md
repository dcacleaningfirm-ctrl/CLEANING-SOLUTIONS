# CEO Hero completion delivery

Netlify checks completed DCA Pro jobs every five minutes. Keep the function disabled until the test job and private credentials are ready. Configure the following only in the Netlify production Functions environment and activate the updated configuration.

| Variable | Test setting |
|---|---|
| CEO_HERO_MODE | test |
| CEO_HERO_WEBHOOK_URL | Private HTTPS destination supplied by James |
| CEO_HERO_SECRET | Shared value supplied by James |
| CEO_HERO_TEST_JOB_ID | Permanent numeric ID of one new synthetic job |
| CEO_HERO_START_AT | Current UTC ISO timestamp set before completing the test job |

Create the synthetic job with DCA office contact details only. Mark it Complete using the normal job board. The sender substitutes Test and the DCA office email and sets the JSON boolean test to true. Check the job event history after the next scheduled run. A received entry means HTTP acceptance only. Give CEO Hero the event ID and obtain confirmation that the test fields arrived, no contact was created and no review request was sent. Re-saving the completed job should leave one receipt.

For a separately approved live launch, retain the same synthetic job ID, move START_AT to the launch instant and set MODE to live. Only completed jobs since that instant qualify. The test job stays excluded. The sender uses the customer's recorded SMS or email opt-in and respects opt-outs. A skipped event means no eligible payload. Non-2xx responses and network failures retry after 30 minutes with the same event ID. If CEO Hero reports a secret mismatch after HTTP acceptance, correct configuration and test using a fresh synthetic job before launch. Remove MODE to pause. On resumption, choose START_AT deliberately to control backlog.
