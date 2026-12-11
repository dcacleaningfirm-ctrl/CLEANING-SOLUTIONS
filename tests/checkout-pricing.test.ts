import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes("/lib/") && specifier.startsWith(".") && specifier.endsWith(".js")) {
      return next(specifier.slice(0, -3) + ".ts", context);
    }
    return next(specifier, context);
  }
});
const { calculateCheckout } = await import("../lib/checkout-pricing.ts");

const expected: Record<string, number> = {
  CARPET119: 14400,
  CARPET159: 18400,
  FIVESTEAM: 18400,
  FIVEDRY229: 22900,
  FIVEDEEP: 25900,
  FIVEPET: 31900,
  CARPET199: 22400,
  CARPET350: 37500,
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
      assert.equal(result.totalCents, totalCents);
      assert.equal(result.depositCents, Math.ceil(totalCents * 0.20));
      assert.equal(result.promotionCode, code);
    });
  }

  it("retains old 4-bedroom links without charging for a fifth room by default", () => {
    const result = calculateCheckout({ orderMode: "special", promotionCode: "CARPET159", quantities: { carpet_rooms: 4 } });
    assert.equal(result.totalCents, 18400);
    assert.equal(result.depositCents, 3680);
  });

  it("rejects new checkout for the retired 12-area special", () => {
    assert.throws(() => calculateCheckout({ orderMode: "special", promotionCode: "CARPET431" }), /Unsupported promotion code/);
  });

  it("charges $175 for standalone dryer cleaning before the common fee", () => {
    const result = calculateCheckout({ orderMode: "general", treatments: ["dryerVent"] });
    assert.equal(result.totalCents, 20000);
    assert.equal(result.depositCents, 4000);
  });

  it("charges $60 for dryer cleaning bundled with carpet, with one fee", () => {
    const result = calculateCheckout({ orderMode: "general", quantities: { carpet_rooms: 3 }, treatments: ["dryerVent"] });
    assert.equal(result.totalCents, 22474);
    assert.equal(result.depositCents, 4495);
  });

  it("includes one dryer vent without a separate fee or duplicate treatment", () => {
    const result = calculateCheckout({ orderMode: "special", promotionCode: "FIVEDRY229", quantities: { carpet_rooms: 5 }, treatments: ["dryerVent"] });
    assert.equal(result.totalCents, 22900);
    assert.equal(result.depositCents, 4580);
    assert.equal(result.quantities.carpet_rooms, 5);
    assert.match(result.serviceDetail, /one accessible dryer vent included; repairs and parts excluded/);
  });

  it("prices any additional carpet area transparently on the bundle", () => {
    const result = calculateCheckout({ orderMode: "special", promotionCode: "FIVEDRY229", quantities: { carpet_rooms: 6 } });
    assert.equal(result.totalCents, 27558);
    assert.equal(result.depositCents, 5512);
  });

  it("prices DUCT299 3 systems with one environmental fee", () => {
    const result = calculateCheckout({
      orderMode: "special",
      promotionCode: "DUCT299",
      quantities: { hvac_units: 3 }
    });
    assert.equal(result.totalCents, 82200);
    assert.equal(result.depositCents, 16440);
  });

  it("prices combo extras on the server", () => {
    const result = calculateCheckout({
      orderMode: "special",
      promotionCode: "COMBO498",
      quantities: { carpet_rooms: 7, hvac_units: 2 }
    });
    assert.equal(result.totalCents, 91516);
    assert.equal(result.depositCents, 18304);
  });

  it("prices a regular multi-service order without any browser total", () => {
    const result = calculateCheckout({
      orderMode: "general",
      promotionCode: "NOT APPLIED",
      quantities: { carpet_rooms: 3, air_vents: 10, sofas: 1 },
      treatments: ["petTreatment", "dryerVent"]
    });
    // 3*46.58 + 155.25 + 10*15.53 + 149.00 + 65 + 60 (bundled rate)
    assert.equal(result.totalCents, 74929);
    assert.equal(result.depositCents, 14986);
  });

  it("applies NEXTDOOR10 only to regular-price upholstery", () => {
    const result = calculateCheckout({
      orderMode: "general",
      promotionCode: "NEXTDOOR10",
      quantities: { armchairs: 1, sofas: 1, sectionals: 1 },
      treatments: ["petTreatment"]
    });
    // Upholstery:  $477.00 - $47.70 (10%, rounded to cents) + $65 pet treatment.
    assert.equal(result.totalCents, 51930);
    assert.equal(result.depositCents, 10386);
    assert.equal(result.promotionCode, "NEXTDOOR10");
    assert.match(result.serviceDetail, /10% off upholstery \(-\$47\.70\)/);
  });

  it("does not allow NEXTDOOR10 without a regular-price upholstery item", () => {
    assert.throws(() => calculateCheckout({
      orderMode: "general",
      promotionCode: "NEXTDOOR10",
      quantities: { carpet_rooms: 2 }
    }), /requires at least one regular-price upholstery item/);
  });

  it("rejects unknown promotion codes", () => {
    assert.throws(() => calculateCheckout({
      orderMode: "special",
      promotionCode: "FAKE1",
      quantities: {}
    }), /Unsupported promotion code/);
  });

  it("ignores unknown treatment keys instead of accepting client pricing", () => {
    const result = calculateCheckout({
      orderMode: "general",
      quantities: { carpet_rooms: 1 },
      treatments: ["petTreatment", "customer_price_1_cent"]
    });
    assert.equal(result.totalCents, 13658);
  });
});
