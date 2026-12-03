import assert from "node:assert/strict";
import test from "node:test";
import { assignmentRecipients, shouldNotifyDevice } from "../lib/route-notification-recipients.ts";

const staff = [
  { id: 1, name: "Owner", email: null },
  { id: 2, name: "Shacole Jackson", email: "linvaderjackson10@gmail.com" },
  { id: 3, name: "Technician", email: null },
  { id: 4, name: "Second technician", email: null }
];
test("only assigned technician and Shacole receive the route", () => {
  assert.deepEqual([...assignmentRecipients(staff, 3)], [3, 2]);
  assert.deepEqual([...assignmentRecipients(staff, 2)], [2]);
  assert.deepEqual([...assignmentRecipients(staff, 99)], [2]);
});
test("legacy owner subscriptions remain separate from crew", () => {
  const route = assignmentRecipients(staff, 3);
  assert.equal(shouldNotifyDevice(undefined, route, false), false);
  assert.equal(shouldNotifyDevice(4, route, false), false);
  assert.equal(shouldNotifyDevice(3, route, false), true);
  assert.equal(shouldNotifyDevice(undefined, new Set([1]), true), true);
  assert.equal(shouldNotifyDevice(3, new Set([1]), true), false);
});
