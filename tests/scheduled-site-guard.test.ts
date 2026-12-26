import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shouldSkipScheduledWork } from "../lib/scheduled-site-guard.ts";

// These are the three actual projects. Only the two measured copies skip.
const canonical = "6905ad23-aaa9-4710-af39-cac89636bb92";
const secondary = ["2a85dacb-2cd2-440e-8732-84783a0f0e4c", "cde9b68c-afd6-4983-9d05-fe6a9e138687"];

test("scheduled-work guard only skips the two verified secondary projects", () => {
  for (const id of secondary) assert.equal(shouldSkipScheduledWork({ site: { id } }), true);
  for (const id of [canonical, "unknown-site", ""]) {
    assert.equal(shouldSkipScheduledWork({ site: { id } }), false);
  }
  assert.equal(shouldSkipScheduledWork(undefined), false);
  assert.equal(shouldSkipScheduledWork({}), false);
});

const schedules = {
  "marketing-dispatch": "* * * * *",
  "ceo-hero-completions": "*/5 * * * *",
  "meta-capi-dispatch": "*/5 * * * *",
  "explee-leads": "*/10 * * * *",
  "revenue-followup": "*/15 * * * *",
  "payment-refund-reconcile": "15,45 * * * *",
};

test("all six published schedules guard before lazy workload loading; canonical cadence is unchanged", () => {
  for (const [name, cron] of Object.entries(schedules)) {
    const source = readFileSync(new URL("../netlify/functions/" + name + ".mts", import.meta.url), "utf8");
    assert.ok(source.includes('schedule: "' + cron + '"'), name);
    const guard = source.indexOf("if (shouldSkipScheduledWork(context))");
    assert.ok(guard > source.indexOf("export default"), name);
    assert.ok(guard < source.indexOf("await import("), name);
    assert.doesNotMatch(source, /^import .* from "..\/..\/db\/index\.js";/m, name);
  }
});
