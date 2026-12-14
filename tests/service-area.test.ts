import assert from "node:assert/strict";
import { test } from "node:test";
import { milesBetween, SERVICE_RADIUS_MILES, serviceCenterFrom, withinServiceRadius } from "../lib/service-radius.ts";

test("63-mile boundary uses the configured center, and Indiana is outside", () => {
  const center = serviceCenterFrom("33.749,-84.388");
  assert.equal(withinServiceRadius(center, center), true);
  assert.equal(withinServiceRadius({ latitude: 41.338, longitude: -86.311 }, center), false);
  assert.equal(SERVICE_RADIUS_MILES, 63);
  const justInside = { latitude: center.latitude + 62.9 / 69, longitude: center.longitude };
  const justOutside = { latitude: center.latitude + 63.1 / 69, longitude: center.longitude };
  assert.ok(milesBetween(center, justInside) < 63);
  assert.ok(milesBetween(center, justOutside) > 63);
  assert.equal(withinServiceRadius(justInside, center), true);
  assert.equal(withinServiceRadius(justOutside, center), false);
});
