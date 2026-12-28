/*
 * Single source of truth for every price shown anywhere on the site.
 * Pages render figures through [data-price-key] / [data-price-compute] spans
 * so a change here updates the homepage, the service pages, the booking
 * steps, the add-ons page and the promotion page at once.
 */
window.DCA_PRICING = Object.freeze({
  version: "2026-12-28-duct-preview",
  currency: "USD",
  environmentalFee: 25,
  services: Object.freeze({
    carpetRoom: Object.freeze({ label: "Carpet cleaning — per room", price: 46.58 }),
    airDuctBase: Object.freeze({ label: "Air duct cleaning — system base", price: 155.25 }),
    airVent: Object.freeze({ label: "Air duct cleaning — per vent/register", price: 15.53 }),
    armchair: Object.freeze({ label: "Armchair or recliner", price: 79.00 }),
    loveseat: Object.freeze({ label: "Standard loveseat", price: 119.00 }),
    sofa: Object.freeze({ label: "Three-seat sofa", price: 149.00 }),
    sectional: Object.freeze({ label: "Standard sectional", price: 249.00 }),
    movePackage: Object.freeze({ label: "Move-in or move-out cleaning package", price: 199.99 })
  }),
  treatments: Object.freeze({
    deepCleaning: Object.freeze({ label: "Heavy-soil pre-treatment", price: 95.00 }),
    dryerVent: Object.freeze({ label: "Dryer vent cleaning — on its own", price: 175.00 }),
    dryerVentAddOn: Object.freeze({ label: "Dryer vent cleaning — added to a cleaning service", price: 60.00 }),
    sanitizer: Object.freeze({ label: "Sanitizer application", price: 45.00 }),
    antimicrobial: Object.freeze({ label: "Antimicrobial treatment", price: 85.00 }),
    petTreatment: Object.freeze({ label: "Pet enzyme treatment — small home", price: 65.00, maxPrice: 120.00, priceDisplay: "Small home $65 · Medium home $80 · Larger home $120" }),
    petTreatmentMedium: Object.freeze({ label: "Pet enzyme treatment — medium home", price: 80.00 }),
    petTreatmentLarge: Object.freeze({ label: "Pet enzyme treatment — larger home", price: 120.00 })
  }),
  coupons: Object.freeze({
    NEXTDOOR10: Object.freeze({
      code: "NEXTDOOR10",
      kind: "upholstery",
      name: "Nextdoor Neighbor Upholstery Coupon",
      discountPercent: 10,
      summary: "Save 10% on DCA's regular armchair, sofa and sectional cleaning prices.",
      terms: Object.freeze([
        "Applies to regular-price armchair, recliner, three-seat sofa and large-sectional upholstery cleaning booked through the NEXTDOOR10 link.",
        "The 10% discount applies to the upholstery cleaning subtotal. Pet-odor, sanitizing, heavy-soil, fabric-protection and other optional treatments remain at their regular prices.",
        "Cannot be combined with UPHOLSTERY199 or another promotion or coupon.",
        "Final scope and price are confirmed after the fabric, condition, dimensions, piece count and accessibility are reviewed before work begins."
      ])
    })
  }),
  /*
   * The move-in / move-out tiers. Each tier stores its published price and the
   * line items that are NOT already priced above; everything that is priced
   * above (rooms of carpet, ducted systems) is described by a count so the
   * market-value breakdown and the savings figure are arithmetic rather than
   * typed. That way a change to carpetRoom or airVent moves the package
   * breakdown with it instead of leaving it quietly wrong.
   */
  packages: Object.freeze({
    basic: Object.freeze({
      label: "Basic Move-In / Move-Out Refresh",
      /* No price of its own: the entry tier IS the movePackage rate above. */
      carpetRooms: 0,
      ductSystems: 0,
      lines: Object.freeze([
        Object.freeze({ label: "General surface cleaning", amount: 65.0 }),
        Object.freeze({ label: "Kitchen & bathroom cleaning", amount: 50.0 }),
        Object.freeze({ label: "Floor sweeping & mopping", amount: 40.0 }),
        Object.freeze({ label: "Dusting (all surfaces)", amount: 25.0 }),
        Object.freeze({ label: "Sanitizing treatment, high-touch surfaces", amount: 20.0 })
      ])
    }),
    deep: Object.freeze({
      label: "Move-In / Move-Out Deep Clean",
      price: 549.99,
      carpetRooms: 3,
      ductSystems: 1,
      ventsPerSystem: 10,
      ductScope: "Vent-only cleaning for up to 10 vents on one HVAC system. Furnace cleaning is not included.",
      furnaceAddOn: Object.freeze({ label: "Optional furnace cleaning", price: 60.00 }),
      includesBasic: true,
      lines: Object.freeze([
        Object.freeze({ label: "Whole-home sanitizing treatment upgrade", amount: 50.0 }),
        Object.freeze({ label: "Kitchen deep degreasing", amount: 35.0 }),
        Object.freeze({ label: "Tile scrubbing & grout cleaning", amount: 15.0 })
      ])
    }),
    complete: Object.freeze({
      label: "Complete Home Move-In / Move-Out Cleaning",
      price: 899.99,
      carpetRooms: 5,
      ductSystems: 2,
      ventsPerSystem: 10,
      furnaceIncluded: true,
      ductScope: "Two HVAC systems, up to 10 vents per system, with furnace cleaning included for both systems.",
      additionalSystem: Object.freeze({ label: "Additional HVAC system with furnace cleaning", price: 199.99, furnaceIncluded: true }),
      exclusions: Object.freeze(["Mold treatment", "Repairs"]),
      secondSystemDiscount: 0.3,
      includesBasic: true,
      lines: Object.freeze([
        Object.freeze({ label: "All household appliance cleaning", amount: 75.0 }),
        Object.freeze({ label: "Green cleaning solutions & products", amount: 45.0 }),
        Object.freeze({ label: "Interior window cleaning", amount: 25.0 }),
        Object.freeze({ label: "Closet & shelf deep cleaning", amount: 15.0 })
      ])
    })
  }),
  /*
   * How a carpeted area is counted. Every carpet special is quoted in areas
   * rather than rooms, and this is the only place the counting is defined, so
   * the promotions page, the quote form and the booking steps cannot each
   * describe it differently.
   */
  carpetAreaRules: Object.freeze({
    rules: Object.freeze([
      "Each standard room counts as 1 area.",
      "A large master bedroom counts as 2 areas.",
      "Stairs count as 1 area.",
      "A landing counts as 1 area.",
      "Walk-in closets are free with service and do not count as an additional area."
    ]),
    example: "3 standard bedrooms + stairs + landing = 5 areas."
  }),

  /*
   * The specials, defined once each. The codes, the banners, the promotion
   * page, the quote form and the booking steps all read these records, and
   * every comparison price is calculated from the catalog above rather than
   * typed in a second time — except where a special publishes its own regular
   * price, which is then carried here verbatim rather than derived.
   *
   * /promotions is the only place any of these are defined. A page that wants
   * one names it by code; nothing about an offer is written out by hand twice.
   */
  specials: Object.freeze([
    Object.freeze({
      code: "CARPET119",
      kind: "carpet",
      name: "3-bedroom carpet cleaning special",
      price: 119.00,
      includedAreas: 3,
      summary: "Up to 3 standard carpeted bedrooms plus one hallway, with fiber rinse and deodorizer included.",
      includes: Object.freeze(["Up to 3 standard carpeted bedrooms", "One hallway", "Fiber rinse", "Deodorizer"]),
      terms: Object.freeze([
        "Covers up to 3 standard carpeted bedrooms and one hallway at one residential address in a single visit.",
        "Fiber rinse and deodorizer are included at no extra charge. Pet-odor, enzyme and heavy-stain treatments are quoted separately.",
        "A standard bedroom is up to 250 square feet. A large master bedroom or oversized room may count as 2 areas.",
        "Furniture must be moved or the carpeted area must be accessible before service.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Request it with the quote form or mention code CARPET119 by phone. Final scope and price are confirmed before work begins."
      ])
    }),
    Object.freeze({
      code: "CARPET159",
      kind: "carpet",
      name: "4-bedroom carpet cleaning special",
      price: 159.00,
      includedAreas: 4,
      summary: "Up to 4 standard carpeted bedrooms plus one hallway, with fiber rinse and deodorizer included.",
      includes: Object.freeze(["Up to 4 standard carpeted bedrooms", "One hallway", "Fiber rinse", "Deodorizer"]),
      terms: Object.freeze([
        "Covers up to 4 standard carpeted bedrooms and one hallway at one residential address in a single visit.",
        "Fiber rinse and deodorizer are included at no extra charge. Pet-odor, enzyme and heavy-stain treatments are quoted separately.",
        "A standard bedroom is up to 250 square feet. A large master bedroom or oversized room may count as 2 areas.",
        "Furniture must be moved or the carpeted area must be accessible before service.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Request it with the quote form or mention code CARPET159 by phone. Final scope and price are confirmed before work begins."
      ])
    }),
    Object.freeze({
      code: "COMBO498",
      kind: "combo",
      name: "Carpet + air duct cleaning combo",
      price: 498.00,
      includedAreas: 5,
      includedUnits: 1,
      summary: "Up to 5 carpeted areas plus one HVAC system in one appointment.",
      includes: Object.freeze(["Carpet deodorizer", "Carpet fiber rinse", "Unlimited supply and return vents", "Furnace cleaning"]),
      terms: Object.freeze([
        "Covers up to 5 carpeted areas and one HVAC system at one residential address in a single appointment.",
        "The carpet service includes deodorizer and fiber rinse. Additional carpeted areas are added at the catalog rate per area.",
        "The air-duct service includes every supply and return vent connected to the first HVAC system, plus furnace cleaning. A second system is $299.00 and a third is $199.00 additional.",
        "This is one defined combined offer and creates one service request. It cannot be combined with another promotion.",
        "Final scope, availability and price are confirmed before work begins."
      ])
    }),
    Object.freeze({"code": "FIVESTEAM", "kind": "carpet", "name": "5-room steam cleaning", "price": 159, "summary": "Steam cleaning for up to five standard carpeted rooms, with fiber rinse and deodorizer.", "includedAreas": 5, "includes": ["Up to five standard carpeted rooms", "Fiber rinse", "Deodorizer"], "terms": ["$184 total for the covered scope, including the $25 environmental fee. The 20% deposit is $36.80.", "One residential address in a single visit. Oversized rooms may count as two areas. Additional areas and optional treatments cost extra.", "Cannot be combined with another offer."]}),
    Object.freeze({
      code: "FIVEDRY229",
      kind: "carpet",
      name: "5-room steam cleaning + dryer vent",
      price: 204,
      includedAreas: 5,
      summary: "Up to five standard carpeted rooms and one accessible dryer vent, cleaned in one visit.",
      includes: Object.freeze(["Steam cleaning for up to five standard rooms", "Fiber rinse and deodorizer", "Cleaning of one accessible dryer vent"]),
      terms: Object.freeze([
        "$229 total for the covered scope, including the $25 environmental fee. The 20% deposit is $45.80.",
        "One residential address in a single visit. Oversized carpeted rooms may count as two areas; additional areas and optional treatments cost extra.",
        "One safely accessible dryer vent only. Dryer vent repairs and parts are not included.",
        "Cannot be combined with another offer."
      ])
    }),
    Object.freeze({"code": "FIVEDEEP", "kind": "carpet", "name": "5-room deep cleaning (+$75)", "price": 234, "summary": "Shampoo, fiber rinse and deodorizer at 600 PSI and 180°F.", "includedAreas": 5, "includes": ["Shampoo, fiber rinse and deodorizer at 600 PSI and 180°F."], "terms": ["A $25 environmental fee applies per order."]}),
    Object.freeze({"code": "FIVEPET", "kind": "carpet", "name": "5-room deep cleaning with pet treatment (+$135)", "price": 294, "summary": "Shampoo, fiber rinse, deodorizer and enzyme treatment for pet urine and odor control at 600 PSI and 210°F.", "includedAreas": 5, "includes": ["Shampoo, fiber rinse, deodorizer and enzyme treatment for pet urine and odor control at 600 PSI and 210°F."], "terms": ["A $25 environmental fee applies per order."]}),
    Object.freeze({
      code: "CARPET199",
      kind: "carpet",
      name: "5 carpeted areas",
      price: 199.00,
      includedAreas: 5,
      summary: "Up to 5 carpeted areas cleaned in one visit.",
      includes: Object.freeze([]),
      terms: Object.freeze([
        "Covers up to 5 carpeted areas at one residential address in a single visit. Additional areas are added at the catalog rate per area.",
        "Areas are counted by the published rules: a standard room is 1 area, a large master bedroom is 2, stairs are 1, a landing is 1, and walk-in closets are free with service.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Request it with the quote form or mention the code on the phone. The promotional rate is confirmed with the rest of the scope before work begins."
      ])
    }),
    Object.freeze({
      code: "CARPET350",
      kind: "carpet",
      name: "10 carpeted areas with shampoo",
      price: 350.00,
      includedAreas: 10,
      summary: "Up to 10 carpeted areas, with shampoo treatment and deodorizer included.",
      includes: Object.freeze(["Shampoo treatment", "Deodorizer"]),
      terms: Object.freeze([
        "Covers up to 10 carpeted areas at one residential address in a single visit. Additional areas are added at the catalog rate per area.",
        "Shampoo treatment and deodorizer are included in the special at no extra charge.",
        "Areas are counted by the published rules: a standard room is 1 area, a large master bedroom is 2, stairs are 1, a landing is 1, and walk-in closets are free with service.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Request it with the quote form or mention the code on the phone. The promotional rate is confirmed with the rest of the scope before work begins."
      ])
    }),
    Object.freeze({
      "code": "DUCT349",
      "kind": "duct",
      "name": "Complete air duct cleaning + sanitizer",
      "price": 324,
      "includedUnits": 1,
      "additionalUnitPrice": 199,
      "additionalUnitFrom": 2,
      "maxUnits": 3,
      "summary": "$349 total including the environmental waste fee. One HVAC system. Accessible supplies, returns, furnace/air-handler cleaning and compatible sanitizer.",
      "includes": [
        "Accessible supply vents, return vents and connected ductwork on one HVAC system",
        "Accessible furnace/air-handler cleaning",
        "Sanitizer on compatible surfaces according to product label"
      ],
      "terms": [
        "$349 total including the $25 environmental waste fee. A 20% deposit is $69.80.",
        "One residential address in one visit. Accessible components only; final scope and appointment time confirmed by the office.",
        "Sanitizer is included only where compatible and permitted by the product label. No mold-remediation or health-outcome claim.",
        "Additional HVAC systems are $199 each in the same visit; the $25 environmental waste fee applies once per order.",
        "Mold treatment, repairs, inaccessible components and unusual or roof access require inspection and a separate approved quote.",
        "Cannot be combined with another promotion. Existing written customer quotes are reviewed separately."
      ]
    }),
    Object.freeze({
      "code": "DUCTDRY525",
      "kind": "duct",
      "name": "Complete air ducts + dryer vent",
      "price": 500,
      "includedUnits": 1,
      "additionalUnitPrice": 199,
      "additionalUnitFrom": 2,
      "maxUnits": 3,
      "summary": "$525 total including the environmental waste fee. One HVAC system plus one standard accessible dryer vent. Accessible supplies, returns, furnace/air-handler cleaning and compatible sanitizer.",
      "includes": [
        "Accessible supply vents, return vents and connected ductwork on one HVAC system",
        "Accessible furnace/air-handler cleaning",
        "Sanitizer on compatible surfaces according to product label",
        "One standard, safely accessible dryer vent; repairs and parts excluded"
      ],
      "terms": [
        "$525 total including the $25 environmental waste fee. A 20% deposit is $105.00.",
        "Includes one dryer vent per order, regardless of the number of HVAC systems. Dryer vent repairs and unusual access are quoted separately.",
        "One residential address in one visit. Accessible components only; final scope and appointment time confirmed by the office.",
        "Sanitizer is included only where compatible and permitted by the product label. No mold-remediation or health-outcome claim.",
        "Additional HVAC systems are $199 each in the same visit; the $25 environmental waste fee applies once per order.",
        "Mold treatment, repairs, inaccessible components and unusual or roof access require inspection and a separate approved quote.",
        "Cannot be combined with another promotion. Existing written customer quotes are reviewed separately."
      ]
    }),
    Object.freeze({
      code: "DUCT299",
      kind: "duct",
      name: "Whole-system air duct cleaning",
      price: 299.00,
      /* The first and second systems are the same price; a third is added at
         the lower rate. Three is as far as the published totals go, so the
         form stops there rather than inventing a fourth-system price. */
      additionalUnitPrice: 199.00,
      additionalUnitFrom: 3,
      maxUnits: 3,
      summary: "$299.00 per HVAC unit — unlimited supply and return vents on that system, furnace cleaning included.",
      includes: Object.freeze(["Unlimited supply vents", "Unlimited return vents", "Furnace cleaning"]),
      terms: Object.freeze([
        "Covers one HVAC unit at $299.00, including every supply vent and return vent connected to that system, with furnace cleaning included. There is no per-vent charge.",
        "The first and second units are $299.00 each. A third unit is $199.00 additional, so one unit is $299.00, two are $598.00 and three are $797.00.",
        "Homes with more than three systems are quoted on site at the same published rates.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Request it with the quote form or mention the code on the phone. The promotional rate is confirmed with the rest of the scope before work begins."
      ])
    }),
    Object.freeze({
      code: "VENTS199",
      kind: "duct",
      name: "Monday-Wednesday air duct special",
      price: 199.00,
      includedVents: 10,
      includedReturns: 1,
      systems: 1,
      summary: "Monday-Wednesday only — one HVAC system, up to 10 supply vents and 1 return.",
      includes: Object.freeze([]),
      terms: Object.freeze([
        "Available for appointments performed Monday through Wednesday only. Thursday through Sunday appointments do not qualify for the $199 VENTS199 promotional rate.",
        "Covers one HVAC system with up to 10 supply vents and 1 return. Additional vents are added at the catalog rate per vent.",
        "Homes with more than one air handler are estimated per system.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Mention the code when you request the estimate. The promotional rate and appointment day are confirmed with the rest of the scope before work begins."
      ])
    }),
    Object.freeze({
      code: "UPHOLSTERY199",
      kind: "upholstery",
      name: "Upholstery cleaning special",
      price: 199.00,
      summary: "One standard sofa, one loveseat and one chair cleaned in one visit, with deodorizer included.",
      includes: Object.freeze(["One standard sofa", "One loveseat", "One chair", "Deodorizer"]),
      terms: Object.freeze([
        "Covers one standard sofa, one loveseat and one chair at one residential address in a single visit.",
        "Professional upholstery cleaning and deodorizer are included at no extra charge.",
        "Sectionals, oversized furniture, specialty fabrics, pet-odor or enzyme treatment, heavy-stain treatment, fabric protector and additional furniture are quoted separately.",
        "Every piece is inspected and colorfast-tested before cleaning. Fabric stains and permanent discoloration are not guaranteed to be removed.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer.",
        "Request it with the quote form or mention the code on the phone. The promotional rate is confirmed with the rest of the scope before work begins."
      ])
    }),
    Object.freeze({
      code: "MOVE249",
      kind: "move",
      name: "Essential Clean",
      price: 324.00,
      summary: "A fresh reset for a small, vacant unit: kitchen, bathrooms, surfaces and floors.",
      includes: Object.freeze([
        "Wipe kitchen counters, sinks and reachable surfaces",
        "Wipe standard appliance exteriors",
        "Clean toilet, sink, tub/shower and mirrors; sanitize compatible high-touch surfaces",
        "Dust reachable surfaces, vacuum and mop suitable hard floors",
        "General wipe-down of reachable surfaces and fixtures",
        "Spot wipe baseboards"
      ]),
      terms: Object.freeze([
        "The $349 starting total includes a $25 environmental fee and covers a vacant unit up to 1,000 sq. ft., one bedroom and one bathroom.",
        "Final pricing depends on property size, condition and scope confirmation. For larger units, severe buildup, pet treatment, restoration, HVAC, or extra work, request a custom quote before paying a deposit. Clear belongings and debris; water and electricity must be on. Trash-outs, hauling, repairs and mold remediation are excluded. Stain or damage removal is not guaranteed.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer."
      ])
    }),
    Object.freeze({
      code: "MOVE399",
      kind: "move",
      name: "Deep Clean",
      price: 524.00,
      summary: "A more detailed reset for a small, vacant unit, including empty cabinets and standard appliance interiors.",
      includes: Object.freeze([
        "Everything in Essential Clean",
        "Detailed baseboards, doors, frames and trim",
        "Wipe empty cabinet interiors",
        "Clean inside one standard oven and one empty refrigerator",
        "Extra attention to ordinary buildup",
        "Detailed kitchens and bathrooms, including ordinary grease and soap buildup"
      ]),
      terms: Object.freeze([
        "The $549 starting total includes a $25 environmental fee and covers a vacant unit up to 1,000 sq. ft., one bedroom and one bathroom.",
        "Final pricing depends on property size, condition and scope confirmation. For larger units, severe buildup, pet treatment, restoration, HVAC, or extra work, request a custom quote before paying a deposit. Clear belongings and debris; water and electricity must be on. Trash-outs, hauling, repairs and mold remediation are excluded. Stain or damage removal is not guaranteed.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer."
      ])
    }),
    Object.freeze({
      code: "MOVE599",
      kind: "move",
      name: "Complete Turnover",
      price: 774.00,
      summary: "Deep cleaning plus up to three standard carpeted areas and finishing details for a small, vacant unit.",
      includes: Object.freeze([
        "Everything in Deep Clean",
        "Professional carpet hot-water extraction (up to 3 standard carpeted areas)",
        "Carpet deodorizer",
        "Wipe empty closet shelves and floors",
        "Detailed floor edges and corners",
        "Final ready-for-occupancy cleaning"
      ]),
      terms: Object.freeze([
        "The $799 starting total includes a $25 environmental fee and covers a vacant unit up to 1,000 sq. ft., one bedroom and one bathroom, including up to three standard carpeted areas.",
        "Final pricing depends on property size, condition and scope confirmation. For larger units, severe buildup, pet treatment, restoration, HVAC, or extra work, request a custom quote before paying a deposit. Clear belongings and debris; water and electricity must be on. Trash-outs, hauling, repairs and mold remediation are excluded. Stain or damage removal is not guaranteed.",
        "Applies to residential addresses inside the published service area and cannot be combined with another offer."
      ])
    })
  ])
});
