// Office-only backup for a newly recorded website booking. The caller supplies
// the mail and persistence adapters so this workflow can be tested without
// notifying anyone or creating a booking.
import { createHash } from "node:crypto";

export const OFFICE_BOOKING_EMAIL = "dcacleaningfirm@gmail.com";
const MANAGER = "https://www.dcacleaningsolutions.com/manager/";

type Booking = {
  id: number;
  customerId?: number | null;
  source: string;
  sourceRef?: string | null;
  formName?: string | null;
};
type Message = { to: string; subject: string; text: string; html: string };
type Receipt = { ok: boolean; provider: string | null; providerRef: string | null; error: string | null };
export type BookingEmailDeps = {
  claim: (id: string, leadId: number) => Promise<boolean>;
  send: (message: Message) => Promise<Receipt>;
  log: (message: Message, receipt: Receipt, customerId: number | null) => Promise<void>;
};

export async function sendOfficeBookingEmail(booking: Booking, deps: BookingEmailDeps) {
  if ((booking.source !== "website" && booking.source !== "bbb") ||
      (booking.formName !== "quick-estimate" && booking.formName !== "paid-web-booking") ||
      !Number.isSafeInteger(booking.id) || booking.id < 1) return "skipped";

  // A provider retry or concurrent replay must not create a second alert.
  // Do not use a customer identifier or any contact data as the claim key.
  const identity = booking.sourceRef ? [booking.formName, booking.source, booking.sourceRef] : ["lead", booking.id];
  const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  const subject = `New website booking request · Lead #${booking.id}`;
  const text = `A new website booking request is in DCA Pro (Lead #${booking.id}). Review the request and confirm the appointment in DCA Pro: ${MANAGER}`;
  const html = `<p>A new website booking request is in DCA Pro (Lead #${booking.id}).</p><p><a href="${MANAGER}">Review the request in DCA Pro</a> and confirm the appointment.</p>`;
  const message = { to: OFFICE_BOOKING_EMAIL, subject, text, html };

  let receipt: Receipt;
  try {
    if (!(await deps.claim(id, booking.id))) return "duplicate";
    receipt = await deps.send(message);
  } catch {
    receipt = { ok: false, provider: null, providerRef: null, error: "Office booking email unavailable" };
  }
  try {
    await deps.log(message, receipt, booking.customerId ?? null);
  } catch {
    console.warn("Office booking email log unavailable", { leadId: booking.id });
  }
  return receipt.ok ? "sent" : "failed";
}
