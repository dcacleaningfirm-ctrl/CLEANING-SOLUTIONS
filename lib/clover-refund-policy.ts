export function confirmedRefundAmount(charge: any, expected: { chargeId: string; amountCents: number }): number | null {
  if (!charge || charge.id !== expected.chargeId || String(charge.currency || "").toLowerCase() !== "usd" ||
      charge.amount !== expected.amountCents || !Number.isSafeInteger(charge.amount_refunded) ||
      charge.amount_refunded < 0 || charge.amount_refunded > expected.amountCents) return null;
  return charge.amount_refunded;
}
