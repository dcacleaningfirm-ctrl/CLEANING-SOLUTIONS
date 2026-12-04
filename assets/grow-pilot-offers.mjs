export const pilotEndsAt = Date.parse("2027-01-11T05:00:00Z");
export const pilotFeeCents = 1350;
export const furnaceCents = 6500;

export const pilotOffers = Object.freeze({
  "GROW-CARPET": Object.freeze({
    name: "Carpet + dryer vent cleaning",
    scope: "Five rooms of steam carpet cleaning with fiber rinse and deodorizer, plus free dryer vent cleaning.",
    priceCents: 15900
  }),
  "GROW-DUCTS": Object.freeze({
    name: "Air ducts + dryer vent cleaning",
    scope: "Supply vents and returns only, up to 10 openings total on one HVAC system, plus dryer vent cleaning.",
    priceCents: 22500
  })
});

export function pilotQuote(code, furnaceRequested, redeemedAt = Date.now()) {
  if (!Object.hasOwn(pilotOffers, code)) return null;
  const offer = pilotOffers[code];
  const expired = redeemedAt >= pilotEndsAt;
  const furnace = code === "GROW-DUCTS" && furnaceRequested === true;
  return {
    ...offer,
    expired,
    furnace,
    totalCents: expired ? 0 : offer.priceCents + pilotFeeCents + (furnace ? furnaceCents : 0)
  };
}
