import { confirmedInvoiceCharge } from "./invoice-payment-policy.ts";
export function confirmedRefundAmount(charge: any, expected: { chargeId: string; amountCents: number }): number | null {
  if (!charge || charge.id !== expected.chargeId || String(charge.currency || "").toLowerCase() !== "usd" ||
      charge.amount !== expected.amountCents || !Number.isSafeInteger(charge.amount_refunded) ||
      charge.amount_refunded < 0 || charge.amount_refunded > expected.amountCents) return null;
  return charge.amount_refunded;
}


// A recovered attempt must match the persisted external reference, including
// known provider IDs. If the capture has already been refunded (or refund
// evidence is absent), do not briefly book gross revenue or send a paid alert.
export function pendingChargeEvidence(charge: any, status: number, expected: { chargeId: string; amountCents: number; externalReference: string | undefined }) {
  if (status < 200 || status >= 300 || !expected.externalReference || charge?.external_reference_id !== expected.externalReference ||
      charge?.id !== expected.chargeId || charge?.amount !== expected.amountCents || charge?.currency !== "usd")
    return "unverified" as const;
  const refunded = confirmedRefundAmount(charge, expected);
  if (refunded === null) return "unverified" as const;
  if (refunded > 0) return "refunded_capture" as const;
  if (confirmedInvoiceCharge({httpStatus:status,charge}, expected.amountCents, expected.externalReference))
    return "confirmed" as const;
  return "unverified" as const;
}
