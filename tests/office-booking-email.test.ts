import test from "node:test";
import assert from "node:assert/strict";
import { OFFICE_BOOKING_EMAIL, sendOfficeBookingEmail, type BookingEmailDeps } from "../lib/office-booking-email.ts";

const booking = { id: 51, customerId: 24, source: "website", formName: "paid-web-booking", sourceRef: "web-reference-1" };
const ok = { ok: true, provider: "mock", providerRef: "mock-email", error: null };
function fixture() {
  const seen = new Set<string>();
  const sent: Parameters<BookingEmailDeps["send"]>[0][] = [];
  const log: Parameters<BookingEmailDeps["log"]>[] = [];
  const deps: BookingEmailDeps = {
    claim: async (id) => { if (seen.has(id)) return false; seen.add(id); return true; },
    send: async (message) => { sent.push(message); return ok; },
    log: async (...args) => { log.push(args); }
  };
  return { deps, sent, log, seen };
}

test("sends one office-only alert for a new, unpaid website checkout", async () => {
  const f = fixture();
  assert.equal(await sendOfficeBookingEmail({...booking, email: "customer@example.test", phone: "5550101"} as typeof booking, f.deps), "sent");
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].to, OFFICE_BOOKING_EMAIL);
  assert.match(f.sent[0].subject, /New website booking request · Lead #51/);
  assert.match(f.sent[0].html, /https:\/\/www\.dcacleaningsolutions\.com\/manager\//);
  assert.doesNotMatch(f.sent[0].text, /customer@example\.test|5550101|paid|payment confirmed/i);
  assert.equal(f.log[0][2], 24);
});

test("accepts BBB website version and skips contact forms and non-website leads", async () => {
  const f = fixture();
  assert.equal(await sendOfficeBookingEmail({ ...booking, source: "bbb", formName: "quick-estimate" }, f.deps), "sent");
  assert.equal(await sendOfficeBookingEmail({ ...booking, formName: "contact" }, f.deps), "skipped");
  assert.equal(await sendOfficeBookingEmail({ ...booking, source: "phone" }, f.deps), "skipped");
  assert.equal(f.sent.length, 1);
});

test("duplicate or concurrent deliveries share one mail claim", async () => {
  const f = fixture();
  const result = await Promise.all([sendOfficeBookingEmail(booking, f.deps), sendOfficeBookingEmail({ ...booking, id: 52 }, f.deps)]);
  assert.deepEqual(result.sort(), ["duplicate", "sent"]);
  assert.equal(f.sent.length, 1);
});

test("email failures are logged without interrupting the booking", async () => {
  const f = fixture();
  f.deps.send = async () => { throw Error("mock failure"); };
  assert.equal(await sendOfficeBookingEmail(booking, f.deps), "failed");
  assert.equal(f.log[0][1].ok, false);
  assert.equal(await sendOfficeBookingEmail(booking, f.deps), "duplicate");
});
