import { describe, expect, it } from "vitest";
import { calculateCheckout } from "../lib/checkout-pricing.js";

const expected: Record<string, number> = {
  CARPET119: 14400,
  CARPET159: 18400,
  FIVESTEAM: 18400,
  FIVEDEEP: 25900,
  FIVEPET: 31900,
  CARPET199: 22400,
  CARPET350: 37500,
  CARPET431: 45600,
  DUCT299: 32400,
  VENTS199: 22400,
  COMBO498: 52300,
  UPHOLSTERY199: 22400,
  MOVE249: 27400,
  MOVE399: 42400,
  MOVE599: 62400
};

describe("server-authoritative checkout pricing", () => {
  for (const [code, totalCents] of Object.entries(expected)) {
    it(`prices ${code} from server rules`, () => {
      const result = calculateCheckout({
        orderMode: "special",
        promotionCode: code,
        quantities: {}
      });
      expect(result.totalCents).toBe(totalCents);
      expect(result.depositCents).toBe(Math.ceil(totalCents * 0.20));
      expect(result.promotionCode).toBe(code);
    });
  }

  it("prices DUCT299 3 systems with one environmental fee", () => {
    const result = calculateCheckout({
      orderMode: "special",
      promotionCode: "DUCT299",
      quantities: { hvac_units: 3 }
    });
    expect(result.totalCents).toBe(82200);
    expect(result.depositCents).toBe(16440);
  });

  it("prices combo extras on the server", () => {
    const result = calculateCheckout({
      orderMode: "special",
      promotionCode: "COMBO498",
      quantities: { carpet_rooms: 7, hvac_units: 2 }
    });
    expect(result.totalCents).toBe(91516);
    expect(result.depositCents).toBe(18304);
  });

  it("prices a regular multi-service order without any browser total", () => {
    const result = calculateCheckout({
      orderMode: "general",
      promotionCode: "NOT APPLIED",
      quantities: { carpet_rooms: 3, air_vents: 10, sofas: 1 },
      treatments: ["petTreatment", "dryerVent"]
    });
    // 3*46.58 + 155.25 + 10*15.53 + 149.00 + 65 + 70 (duct add-on rate)
    expect(result.totalCents).toBe(73429);
    expect(result.depositCents).toBe(14686);
  });

  it("applies NEXTDOOR10 only to regular-price upholstery", () => {
    const result = calculateCheckout({
      orderMode: "general",
      promotionCode: "NEXTDOOR10",
      quantities: { armchairs: 1, sofas: 1, sectionals: 1 },
      treatments: ["petTreatment"]
    });
    // Upholstery:  $477.00 - $47.70 (10%, rounded to cents) + $65 pet treatment.
    expect(result.totalCents).toBe(51930);
    expect(result.depositCents).toBe(10386);
    expect(result.promotionCode).toBe("NEXTDOOR10");
    expect(result.serviceDetail).toMatch(/10% off upholstery \(-\$47\.70\)/);
  });

  it("does not allow NEXTDOOR10 without a regular-price upholstery item", () => {
    expect(() => calculateCheckout({
      orderMode: "general",
      promotionCode: "NEXTDOOR10",
      quantities: { carpet_rooms: 2 }
    })).toThrow(/requires at least one regular-price upholstery item/);
  });

  it("rejects unknown promotion codes", () => {
    expect(() => calculateCheckout({
      orderMode: "special",
      promotionCode: "FAKE1",
      quantities: {}
    })).toThrow(/Unsupported promotion code/);
  });

  it("ignores unknown treatment keys instead of accepting client pricing", () => {
    const result = calculateCheckout({
      orderMode: "general",
      quantities: { carpet_rooms: 1 },
      treatments: ["petTreatment", "customer_price_1_cent"]
    });
    expect(result.totalCents).toBe(11158);
  });
});
