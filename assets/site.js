(function () {
  "use strict";

  var pricing = window.DCA_PRICING;
  var money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: pricing ? pricing.currency : "USD"
  });

  var DRAFT_KEY = "dca-booking-draft";

  /* Every special is looked up by its code, so a page or a link names an offer
     the same way a customer does. The two the site refers to by role rather
     than by code — the banner promotion and the entry carpet special — are
     resolved once here. */
  function special(code) {
    if (!pricing || !pricing.specials) return null;
    for (var i = 0; i < pricing.specials.length; i += 1) {
      if (pricing.specials[i].code === code) return pricing.specials[i];
    }
    return null;
  }

  var bannerPromotion = special("VENTS199");
  var entryCarpetSpecial = special("CARPET199");
  var nextdoorCoupon = pricing && pricing.coupons ? pricing.coupons.NEXTDOOR10 : null;

  /* A special's comparison price: whatever it publishes as its own regular
     price, and otherwise the catalog's price for the same work. Returning 0
     means there is no honest comparison to draw, and the page shows none. */
  function specialRegularPrice(offer) {
    if (!offer || !pricing) return 0;
    if (offer.regularPrice) return toCents(offer.regularPrice);

    var services = pricing.services;
    if (offer.kind === "carpet" && offer.includedAreas) {
      return toCents(offer.includedAreas * services.carpetRoom.price);
    }
    if (offer.includedVents) {
      return toCents(services.airDuctBase.price + offer.includedVents * services.airVent.price);
    }
    return 0;
  }

  function specialSavings(offer) {
    var regular = specialRegularPrice(offer);
    return regular > offer.price ? toCents(regular - offer.price) : 0;
  }

  /* Which quantity a special is counted in, and which of the booking form's
     registered fields carries it.
     A future offer can name its own quantity outright — quantityField and the
     labels beside it — and the booking page adopts it without a code change.
     An offer that is a flat price with nothing to count says so by declaring
     none of these, and the page hides the counters rather than inventing one. */
  function specialQuantity(offer) {
    if (!offer) return null;
    if (offer.quantityField) {
      return {
        field: offer.quantityField,
        label: offer.quantityLabel || "Quantity",
        noun: offer.quantityNoun || "items",
        included: offer.includedQuantity,
        max: offer.maxQuantity
      };
    }
    if (offer.kind === "carpet") {
      return { field: "carpet_rooms", label: "Carpeted areas", noun: "areas", included: offer.includedAreas, max: 40 };
    }
    if (offer.additionalUnitPrice) {
      return { field: "hvac_units", label: "HVAC units / systems", noun: "units", included: 1, max: offer.maxUnits };
    }
    if (offer.includedVents) {
      return { field: "air_vents", label: "Supply vents", noun: "vents", included: offer.includedVents, max: 60 };
    }
    return { field: null, label: "Not applicable", noun: "items", included: 1, max: 0 };
  }

  function specialQuantities(offer) {
    if (offer && offer.kind === "combo") {
      return [
        { field: "carpet_rooms", label: "Carpeted areas", noun: "areas", included: offer.includedAreas || 5, max: 40 },
        { field: "hvac_units", label: "HVAC units / systems", noun: "units", included: offer.includedUnits || 1, max: 3 }
      ];
    }
    return [specialQuantity(offer)];
  }

  /* The estimate for one special at a given quantity. Each shape of offer is
     priced the way its own terms describe, so the figure on the page and the
     sentence in the terms cannot disagree. */
  function specialEstimate(offer, quantity, secondaryQuantity) {
    var lines = [];
    var total = 0;

    function add(label, detail, amount) {
      lines.push({ label: label, detail: detail, total: amount });
      total += amount;
    }

    if (!offer || !pricing || quantity <= 0) return { lines: lines, total: 0 };

    if (offer.kind === "combo") {
      var carpetResult = specialEstimate(special("CARPET199"), quantity);
      var ductResult = specialEstimate(special("DUCT299"), secondaryQuantity || offer.includedUnits || 1);
      return {
        lines: carpetResult.lines.concat(ductResult.lines),
        total: toCents(carpetResult.total + ductResult.total)
      };
    }

    var services = pricing.services;
    var title = offer.name + " (" + offer.code + ")";

    if (offer.kind === "carpet") {
      add(title, "Up to " + offer.includedAreas + " areas", offer.price);
      var extraAreas = Math.max(0, quantity - offer.includedAreas);
      if (extraAreas > 0) {
        add(
          "Additional areas beyond the special",
          extraAreas + " × " + formatPrice(services.carpetRoom.price),
          extraAreas * services.carpetRoom.price
        );
      }
    } else if (offer.additionalUnitPrice) {
      var units = offer.maxUnits ? Math.min(quantity, offer.maxUnits) : quantity;
      var baseUnits = Math.min(units, offer.additionalUnitFrom - 1);
      add(title, baseUnits + " × " + formatPrice(offer.price) + " per HVAC unit", baseUnits * offer.price);

      var extraUnits = units - baseUnits;
      if (extraUnits > 0) {
        add(
          "Additional HVAC unit",
          extraUnits + " × " + formatPrice(offer.additionalUnitPrice),
          extraUnits * offer.additionalUnitPrice
        );
      }
    } else if (offer.includedVents) {
      add(title, "Up to " + offer.includedVents + " vents", offer.price);
      var extraVents = Math.max(0, quantity - offer.includedVents);
      if (extraVents > 0) {
        add(
          "Additional vents beyond the promotion",
          extraVents + " × " + formatPrice(services.airVent.price),
          extraVents * services.airVent.price
        );
      }
    } else {
      /* An offer that counts nothing — a flat promotional price. Priced here
         rather than left at zero so a future catalog entry of that shape is
         bookable the day it is added. */
      add(title, "Flat promotional rate", offer.price);
    }

    return { lines: lines, total: toCents(total) };
  }

  var QUANTITY_FIELDS = [
    "carpet_rooms",
    "air_vents",
    "armchairs",
    "loveseats",
    "sofas",
    "sectionals",
    "move_packages"
  ];

  var CONTACT_FIELDS = [
    "customer_name",
    "phone",
    "email",
    "service_address",
    "city",
    "state",
    "zip_code",
    "preferred_date",
    "preferred_time",
    "contact_method",
    "job_description"
  ];

  function formatPrice(value) {
    return money.format(Number(value) || 0);
  }

  function toCount(value) {
    var number = Math.floor(Number(value) || 0);
    return number > 0 ? number : 0;
  }

  function toCents(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  /* "carpetPromoField" -> "carpet-promo-field", so a dataset key and the
     attribute selector that finds it are written once rather than twice. */
  function dashed(key) {
    return key.replace(/[A-Z]/g, function (letter) {
      return "-" + letter.toLowerCase();
    });
  }

  /* ---------------------------------------------------------------- pricing */

  /* Sum of a package tier's own line items — the ones not priced elsewhere. */
  function packageLineTotal(tier) {
    return tier.lines.reduce(function (sum, line) {
      return sum + line.amount;
    }, 0);
  }

  /* A tier's market value: its own lines, plus the entry tier if it builds on
     it, plus the catalog cost of the carpet rooms and ducted systems it covers. */
  function packageMarketValue(key) {
    var services = pricing.services;
    var tier = pricing.packages[key];
    var total = packageLineTotal(tier);

    if (tier.includesBasic) total += packageLineTotal(pricing.packages.basic);
    total += tier.carpetRooms * services.carpetRoom.price;

    for (var index = 0; index < tier.ductSystems; index += 1) {
      /* Round the published system figure first, then discount it — that is the
         order a customer reads it in, so the table matches their own arithmetic. */
      var system = toCents(services.airDuctBase.price + tier.ventsPerSystem * services.airVent.price);
      /* Only the first system is at full rate; the rest carry the tier discount. */
      if (index > 0 && tier.secondSystemDiscount) system = toCents(system * (1 - tier.secondSystemDiscount));
      total += system;
    }

    return toCents(total);
  }

  function packagePrice(key) {
    var tier = pricing.packages[key];
    return tier.price === undefined ? pricing.services.movePackage.price : tier.price;
  }

  function computed(name) {
    if (!pricing) return 0;
    var services = pricing.services;
    var promotion = bannerPromotion;

    switch (name) {
      case "promoPrice":
        return promotion.price;
      case "promoRegular":
        return services.airDuctBase.price + promotion.includedVents * services.airVent.price;
      case "promoSavings":
        return computed("promoRegular") - promotion.price;
      case "carpetPromoPrice":
        return entryCarpetSpecial.price;
      case "carpetPromoRegular":
        return specialRegularPrice(entryCarpetSpecial);
      case "carpetPromoSavings":
        return specialSavings(entryCarpetSpecial);
      case "ductTypicalLow":
        return services.airDuctBase.price + 8 * services.airVent.price;
      case "ductTypicalHigh":
        return services.airDuctBase.price + 15 * services.airVent.price;
      case "ductOneSystemTenVents":
        return toCents(services.airDuctBase.price + 10 * services.airVent.price);
      case "ductSecondSystemTenVents":
        return toCents(computed("ductOneSystemTenVents") * (1 - pricing.packages.complete.secondSystemDiscount));
      case "packageBasicPrice":
        return packagePrice("basic");
      case "packageDeepPrice":
        return packagePrice("deep");
      case "packageCompletePrice":
        return packagePrice("complete");
      case "packageBasicValue":
        return packageMarketValue("basic");
      case "packageDeepValue":
        return packageMarketValue("deep");
      case "packageCompleteValue":
        return packageMarketValue("complete");
      case "packageDeepSavings":
        return packageMarketValue("deep") - packagePrice("deep");
      case "packageCompleteSavings":
        return packageMarketValue("complete") - packagePrice("complete");
      case "packageDeepCarpet":
        return pricing.packages.deep.carpetRooms * services.carpetRoom.price;
      case "packageCompleteCarpet":
        return pricing.packages.complete.carpetRooms * services.carpetRoom.price;
      default:
        return 0;
    }
  }

  /* A checklist of catalog sentences — terms, inclusions — built the same way
     everywhere it appears. */
  function fillCheckList(list, entries) {
    list.innerHTML = "";
    (entries || []).forEach(function (entry) {
      var item = document.createElement("li");
      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      var use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      svg.setAttribute("class", "icon");
      svg.setAttribute("aria-hidden", "true");
      use.setAttribute("href", "/assets/icons.svg#icon-check");
      svg.appendChild(use);
      var text = document.createElement("span");
      text.textContent = entry;
      item.append(svg, text);
      list.appendChild(item);
    });
  }

  /* Any block that names a special by code fills itself from that record: its
     figures, its terms, what it includes, and the link that books it. A card
     is therefore written once as markup and never carries a number of its
     own. */
  function renderSpecials(scope) {
    scope.querySelectorAll("[data-special]").forEach(function (block) {
      var offer = special(block.dataset.special);
      if (!offer) return;

      block.querySelectorAll("[data-special-field]").forEach(function (element) {
        var key = element.dataset.specialField;
        var value;

        if (key === "price") value = formatPrice(offer.price);
        else if (key === "totalWithFee") value = formatPrice(offer.price + (pricing.environmentalFee ?? 25));
        else if (key === "regularPrice") value = formatPrice(specialRegularPrice(offer));
        else if (key === "savings") value = formatPrice(specialSavings(offer));
        else if (key === "additionalUnitPrice") value = formatPrice(offer.additionalUnitPrice);
        else value = offer[key];

        if (value !== undefined && value !== null) element.textContent = String(value);
      });

      block.querySelectorAll("[data-special-terms]").forEach(function (list) {
        fillCheckList(list, offer.terms);
      });

      /* A published total at a given quantity — the "1 unit / 2 units / 3
         units" table on the promotions page is this, so the totals are the
         same arithmetic the quote form runs rather than three typed figures. */
      block.querySelectorAll("[data-special-total]").forEach(function (element) {
        var quantity = Number(element.dataset.specialTotal) || 0;
        element.textContent = formatPrice(specialEstimate(offer, quantity).total);
      });

      block.querySelectorAll("[data-special-includes]").forEach(function (list) {
        fillCheckList(list, offer.includes);
      });

      /* Every Book This Special button points at the quote form with its own
         code attached, which is what carries the code onto the request. */
      block.querySelectorAll("[data-special-link]").forEach(function (link) {
        link.setAttribute("href", "/quote?code=" + encodeURIComponent(offer.code));
      });

      /* No published comparison price means no savings claim on the card. */
      block.querySelectorAll("[data-special-savings]").forEach(function (element) {
        element.hidden = specialSavings(offer) <= 0;
      });
    });
  }

  /* How carpeted areas are counted, published from the one record that
     defines it for every carpet special. */
  function renderAreaRules(scope) {
    if (!pricing.carpetAreaRules) return;

    scope.querySelectorAll("[data-area-rules]").forEach(function (list) {
      fillCheckList(list, pricing.carpetAreaRules.rules);
    });

    scope.querySelectorAll("[data-area-example]").forEach(function (element) {
      element.textContent = pricing.carpetAreaRules.example;
    });
  }

  function renderPrices(root) {
    if (!pricing) return;
    var scope = root || document;

    scope.querySelectorAll("[data-price-key]").forEach(function (element) {
      var group = element.dataset.priceGroup || "services";
      var item = pricing[group] && pricing[group][element.dataset.priceKey];
      if (item) element.textContent = item.priceDisplay || formatPrice(item.price);
    });

    scope.querySelectorAll("[data-price-compute]").forEach(function (element) {
      element.textContent = formatPrice(computed(element.dataset.priceCompute));
    });

    /* Same figure, but with the cents raised — keeps the package cards' type
       treatment while the number itself still comes from the catalog. */
    scope.querySelectorAll("[data-price-split]").forEach(function (element) {
      var parts = formatPrice(computed(element.dataset.priceSplit)).split(".");
      element.textContent = parts[0];
      if (parts.length > 1) {
        var cents = document.createElement("span");
        cents.className = "cents";
        cents.textContent = "." + parts[1];
        element.appendChild(cents);
      }
    });

    /* The two specials the site refers to by role rather than by code render
       through their own attributes, so a page picks the record it wants and
       neither one can drift from the catalog. */
    [
      { record: bannerPromotion, field: "promoField", terms: "promoTerms" },
      { record: entryCarpetSpecial, field: "carpetPromoField", terms: "carpetPromoTerms" }
    ].forEach(function (offer) {
      if (!offer.record) return;

      scope.querySelectorAll("[data-" + dashed(offer.field) + "]").forEach(function (element) {
        var value = offer.record[element.dataset[offer.field]];
        if (value !== undefined && value !== null) element.textContent = String(value);
      });

      /* The terms live in the catalog too, so one edit updates them all. */
      scope.querySelectorAll("[data-" + dashed(offer.terms) + "]").forEach(function (list) {
        fillCheckList(list, offer.record.terms);
      });
    });

    renderSpecials(scope);
    renderAreaRules(scope);

    /* Package breakdown rows that are unique to a tier. The rows built from
       catalog rates stay in the markup as compute spans; these are the tier's
       own items, so they are written once in the catalog and rendered here. */
    scope.querySelectorAll("[data-package-lines]").forEach(function (body) {
      var tier = pricing.packages[body.dataset.packageLines];
      if (!tier) return;
      body.innerHTML = "";
      tier.lines.forEach(function (line) {
        var row = document.createElement("tr");
        var name = document.createElement("td");
        name.textContent = line.label;
        var amount = document.createElement("td");
        amount.textContent = formatPrice(line.amount);
        row.append(name, amount);
        body.appendChild(row);
      });
    });
  }

  /* ------------------------------------------------------------ draft state */

  function readDraft() {
    var draft = { treatments: [] };
    try {
      var stored = window.sessionStorage.getItem(DRAFT_KEY);
      if (stored) draft = JSON.parse(stored) || draft;
    } catch (error) {
      /* Private browsing or storage disabled — each step still works alone. */
    }
    if (!Array.isArray(draft.treatments)) draft.treatments = [];

    /* A coupon link carries its code onto the first booking page. The code is
       then kept in the same session draft as the selected furniture so it
       survives every later step without exposing pricing authority to the
       browser. The server recalculates the discount before creating a deposit. */
    try {
      var requestedCoupon = new URLSearchParams(window.location.search).get("code");
      if (nextdoorCoupon && requestedCoupon && requestedCoupon.toUpperCase() === nextdoorCoupon.code) {
        draft.coupon_code = nextdoorCoupon.code;
        draft.promo_applied = false;
      }
    } catch (error) {}

    return draft;
  }

  function writeDraft(draft) {
    try {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      return true;
    } catch (error) {
      /* Nothing to do — the review step still collects anything re-entered. */
      return false;
    }
  }

  /* The dryer vent service-page link selects exactly that treatment once.
     Preserve any existing estimate (including the bundled rate) and let the
     customer deselect it. Consume only this service parameter after saving;
     otherwise a reload or Clear my selections could silently add it again.
     Never discard the marketing query parameters or create a booking here. */
  function applyDryerVentEntry(form, draft) {
    if (!form.querySelector("input[type='checkbox'][data-treatment='dryerVent']")) return;
    try {
      var url = new URL(window.location.href);
      if (url.searchParams.get("service") !== "dryer-vent") return;
      if (draft.treatments.indexOf("dryerVent") === -1) draft.treatments.push("dryerVent");
      if (writeDraft(draft)) {
        url.searchParams.delete("service");
        window.history.replaceState(window.history.state, "", url.href);
      }
    } catch (error) {
      /* A blocked storage/history operation must not prevent a regular estimate. */
    }
  }

  /* The dryer vent rate depends on whether duct cleaning is in the same visit. */
  function hasBundledCleaning(draft) {
    return ["carpet_rooms", "air_vents", "armchairs", "loveseats", "sofas", "sectionals", "move_packages"]
      .some(function (key) { return toCount(draft[key]) > 0; });
  }

  function dryerVentItem(draft) {
    var treatments = pricing.treatments;
    return hasBundledCleaning(draft) ? treatments.dryerVentAddOn : treatments.dryerVent;
  }

  function calculate(draft) {
    var lines = [];
    var total = 0;

    if (!pricing) return { lines: lines, total: total };

    var services = pricing.services;
    var treatments = pricing.treatments;
    var promotion = bannerPromotion;

    function add(label, detail, amount) {
      lines.push({ label: label, detail: detail, total: amount });
      total += amount;
    }

    function addUnits(item, count) {
      if (count <= 0) return;
      add(item.label, count + " × " + formatPrice(item.price), count * item.price);
    }

    addUnits(services.carpetRoom, toCount(draft.carpet_rooms));

    var vents = toCount(draft.air_vents);
    if (vents > 0) {
      if (draft.promo_applied) {
        add(
          promotion.name + " (" + promotion.code + ")",
          "Up to " + promotion.includedVents + " vents",
          promotion.price
        );
        var extraVents = Math.max(0, vents - promotion.includedVents);
        if (extraVents > 0) {
          add(
            "Additional vents beyond the promotion",
            extraVents + " × " + formatPrice(services.airVent.price),
            extraVents * services.airVent.price
          );
        }
      } else {
        add(services.airDuctBase.label, "1 × " + formatPrice(services.airDuctBase.price), services.airDuctBase.price);
        addUnits(services.airVent, vents);
      }
    }

    var upholsterySubtotal = 0;
    var armchairs = toCount(draft.armchairs);
    var loveseats = toCount(draft.loveseats);
    var sofas = toCount(draft.sofas);
    var sectionals = toCount(draft.sectionals);
    addUnits(services.armchair, armchairs);
    addUnits(services.loveseat, loveseats);
    addUnits(services.sofa, sofas);
    addUnits(services.sectional, sectionals);
    upholsterySubtotal += armchairs * services.armchair.price;
    upholsterySubtotal += loveseats * services.loveseat.price;
    upholsterySubtotal += sofas * services.sofa.price;
    upholsterySubtotal += sectionals * services.sectional.price;

    var couponApplied = Boolean(
      nextdoorCoupon
      && draft.coupon_code === nextdoorCoupon.code
      && upholsterySubtotal > 0
      && !draft.promo_applied
    );
    if (couponApplied) {
      var couponDiscount = toCents(upholsterySubtotal * nextdoorCoupon.discountPercent / 100);
      add(
        nextdoorCoupon.name + " (" + nextdoorCoupon.code + ")",
        nextdoorCoupon.discountPercent + "% off regular upholstery prices",
        -couponDiscount
      );
    }
    addUnits(services.movePackage, toCount(draft.move_packages));

    draft.treatments.forEach(function (key) {
      var item = key === "dryerVent" ? dryerVentItem(draft) : treatments[key];
      if (!item) return;
      add(item.label, key.indexOf("petTreatment") === 0 ? "Optional add-on; home size confirmed before treatment" : "Optional add-on", item.price);
    });

    if (lines.length) add("Environmental fee", "Per order", (pricing.environmentalFee ?? 25));
    return { lines: lines, total: total, couponApplied: couponApplied };
  }

  function describe(draft) {
    return calculate(draft).lines.map(function (line) {
      return line.label + ": " + formatPrice(line.total);
    }).join("; ");
  }

  /* --------------------------------------------------------------- summary */

  function renderSummary(draft) {
    var result = calculate(draft);

    document.querySelectorAll("[data-nextdoor-coupon-applied]").forEach(function (element) {
      element.hidden = !nextdoorCoupon || draft.coupon_code !== nextdoorCoupon.code;
    });

    document.querySelectorAll("[data-estimate-total]").forEach(function (element) {
      element.textContent = formatPrice(result.total);
    });

    document.querySelectorAll("[data-estimate-breakdown]").forEach(function (list) {
      list.innerHTML = "";

      if (!result.lines.length) {
        var empty = document.createElement("li");
        empty.className = "estimate-empty";
        empty.textContent = "Nothing selected yet. Add quantities on any step to build your planning estimate.";
        list.appendChild(empty);
        return;
      }

      result.lines.forEach(function (line) {
        var item = document.createElement("li");
        var description = document.createElement("span");
        var value = document.createElement("strong");
        description.textContent = line.label + " · " + line.detail;
        value.textContent = formatPrice(line.total);
        item.append(description, value);
        list.appendChild(item);
      });
    });

    /* The dryer vent add-on card shows whichever of the two rates applies. */
    document.querySelectorAll("[data-dryer-vent-selected]").forEach(function (element) {
      element.hidden = draft.treatments.indexOf("dryerVent") === -1;
    });

    document.querySelectorAll("[data-dryer-vent-price]").forEach(function (element) {
      element.textContent = formatPrice(dryerVentItem(draft).price);
    });

    document.querySelectorAll("[data-dryer-vent-context]").forEach(function (element) {
      element.textContent = hasBundledCleaning(draft)
        ? "Bundled rate because your estimate includes another cleaning service."
        : "Stand-alone rate. It drops to " + formatPrice(pricing.treatments.dryerVentAddOn.price) + " when booked with another cleaning service.";
    });

    return result;
  }

  /* ------------------------------------------------------------ step forms */

  function collectStep(form, draft) {
    QUANTITY_FIELDS.concat(CONTACT_FIELDS).forEach(function (name) {
      var field = form.elements[name];
      if (field && typeof field.value === "string") draft[name] = field.value;
    });

    var treatmentBoxes = form.querySelectorAll("input[type='checkbox'][data-treatment]");
    if (treatmentBoxes.length) {
      var selected = [];
      treatmentBoxes.forEach(function (box) {
        if (box.checked) selected.push(box.dataset.treatment);
      });
      var petSize = form.querySelector("[data-pet-size]");
      if (petSize && ["petTreatment", "petTreatmentMedium", "petTreatmentLarge"].indexOf(petSize.value) !== -1) selected.push(petSize.value);
      draft.treatments = selected;
    }

    var promoBox = form.querySelector("input[type='checkbox'][data-promo-toggle]");
    if (promoBox) {
      draft.promo_applied = promoBox.checked;
      if (promoBox.checked) draft.coupon_code = "";
    }

    return draft;
  }

  function restoreStep(form, draft) {
    QUANTITY_FIELDS.concat(CONTACT_FIELDS).forEach(function (name) {
      var field = form.elements[name];
      if (field && draft[name] !== undefined && typeof field.value === "string") field.value = draft[name];
    });

    form.querySelectorAll("input[type='checkbox'][data-treatment]").forEach(function (box) {
      box.checked = draft.treatments.indexOf(box.dataset.treatment) !== -1;
    });

    var petSize = form.querySelector("[data-pet-size]");
    if (petSize) petSize.value = draft.treatments.find(function (key) { return ["petTreatment", "petTreatmentMedium", "petTreatmentLarge"].indexOf(key) !== -1; }) || "";

    var promoBox = form.querySelector("input[type='checkbox'][data-promo-toggle]");
    if (promoBox) promoBox.checked = Boolean(draft.promo_applied);
  }

  function setupClearDraft() {
    var clear = document.querySelector("[data-clear-draft]");
    if (!clear) return;

    clear.addEventListener("click", function () {
      try {
        window.sessionStorage.removeItem(DRAFT_KEY);
      } catch (error) {
        /* Ignore — the reload below still resets the visible fields. */
      }
      window.location.reload();
    });
  }

  function setupStepForm() {
    var form = document.querySelector("[data-step-form]");
    if (!form || !pricing) return;

    var draft = readDraft();
    applyDryerVentEntry(form, draft);
    restoreStep(form, draft);
    renderSummary(draft);

    function sync() {
      draft = collectStep(form, draft);
      writeDraft(draft);
      renderSummary(draft);
    }

    form.addEventListener("input", sync);
    form.addEventListener("change", sync);

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      sync();
      var next = form.dataset.next;
      if (next) window.location.href = next;
    });
  }

  /* Pages that only display the running estimate and have no inputs of their own. */
  function setupSummaryOnly() {
    if (document.querySelector("[data-step-form]") || document.querySelector("[data-review-form]")) return;
    if (!document.querySelector("[data-estimate-total]") || !pricing) return;
    renderSummary(readDraft());
  }

  /* ----------------------------------------------------------- review step */

  function setupReviewForm() {
    var form = document.querySelector("[data-review-form]");
    if (!form || !pricing) return;

    var draft = readDraft();

    restoreStep(form, draft);

    var dateInput = form.elements.preferred_date;
    if (dateInput) {
      var today = new Date();
      dateInput.min = today.getFullYear()
        + "-" + String(today.getMonth() + 1).padStart(2, "0")
        + "-" + String(today.getDate()).padStart(2, "0");
    }

    function setHidden(name, value) {
      var field = form.elements[name];
      if (field) field.value = value;
    }

    function sync() {
      draft = collectStep(form, draft);
      writeDraft(draft);
      var result = renderSummary(draft);

      QUANTITY_FIELDS.forEach(function (name) {
        setHidden(name, String(toCount(draft[name])));
      });

      setHidden("selected_add_ons", draft.treatments.map(function (key) {
        var item = key === "dryerVent" ? dryerVentItem(draft) : pricing.treatments[key];
        return item ? item.label : key;
      }).join("; ") || "None selected");

      var activeCode = result.couponApplied
        ? nextdoorCoupon.code
        : (draft.promo_applied ? bannerPromotion.code : "Not applied");
      var activeName = result.couponApplied
        ? nextdoorCoupon.name
        : (draft.promo_applied ? bannerPromotion.name : "Not applied");
      var upholsteryPieces = toCount(draft.armchairs) + toCount(draft.loveseats) + toCount(draft.sofas) + toCount(draft.sectionals);
      setHidden("promotion_code", activeCode);
      setHidden("promotion_name", activeName);
      setHidden("promotion_quantity", result.couponApplied ? String(upholsteryPieces) : "0");
      setHidden("promotion_quantity_label", result.couponApplied ? "Upholstery pieces" : "Not applicable");
      setHidden("planning_estimate", formatPrice(result.total));
      setHidden("estimate_breakdown", describe(draft) || "No priced services selected");
      setHidden("pricing_version", pricing.version);
    }

    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
    sync();
  }

  /* --------------------------------------------------- netlify submission */

  /*
   * One place where a form on this site is handed to Netlify Forms, so every
   * promotion that uses the booking system submits the same way and a new
   * offer needs no submission code of its own.
   *
   * Netlify records a submission for a POST to any real path on the site as
   * long as the body carries the `form-name` of a form registered at deploy
   * time, and answers with that form's success page. The site root is the
   * default target because it is the one path that always exists and cannot be
   * renamed out from under the pages that post to it.
   */
  var NETLIFY_FORM_ENDPOINT = "/";

  function netlifySubmit(form) {
    var prepare = window.DCAPropertyPhotos ? window.DCAPropertyPhotos.prepare(form) : Promise.resolve(null);
    return prepare.then(function () {
    var body = new URLSearchParams();

    /* Built field by field rather than handed straight to URLSearchParams: a
       File value would otherwise be stringified into the body as
       "[object File]" and quietly replace the customer's answer. */
    new FormData(form).forEach(function (value, key) {
      if (typeof value === "string") body.append(key, value);
    });

    return fetch(form.dataset.netlifySubmit || NETLIFY_FORM_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString()
    }).then(function (response) {
      if (!response.ok) throw new Error("Netlify Forms answered " + response.status);
      return response;
    });
    });
  }

  /* The first control the browser will refuse to submit on, if there is one.
     Read from the live validity state rather than by calling checkValidity():
     that call fires an `invalid` event of its own, and anything listening for
     invalid controls would then be asking the same question from inside its
     own answer. */
  function firstInvalidControl(form) {
    var controls = form.querySelectorAll("input, select, textarea");
    for (var index = 0; index < controls.length; index += 1) {
      var control = controls[index];
      if (control.willValidate && control.validity && !control.validity.valid) return control;
    }
    return null;
  }

  function isVisible(element) {
    return Boolean(element && (element.offsetWidth || element.offsetHeight || element.getClientRects().length));
  }

  /* ------------------------------------------------------ special requests */

  /*
   * The request form behind every "Book This Special" button. It is a second
   * entry point into the same `quick-estimate` Netlify form the booking flow
   * submits to, so a promotion request and a full booking request land in one
   * submission list rather than two. Every field it sends is declared on the
   * booking review form, which is the page Netlify parses at deploy time to
   * register the form and its fields. The AJAX request carries that registered
   * name in `form-name` and posts through the shared submitter above, while the
   * ordinary form action remains the no-JavaScript fallback.
   *
   * Which special is being requested is carried by the promotion_code select,
   * a registered field in its own right, and the menu is built from the shared
   * catalog. The code therefore travels with the request whether or not
   * JavaScript ran, a link of the form /quote?code=CARPET350 only has to
   * preselect it, and a promotion added to the catalog later is bookable and
   * submittable through this same form without a line of code of its own.
   */
  function setupQuoteForm() {
    var form = document.querySelector("[data-quote-form]");
    if (!form || !pricing) return;

    var confirmation = document.querySelector("[data-quote-confirmation]");
    var panel = document.querySelector("[data-quote-panel]");
    var status = form.querySelector("[data-quote-status]");
    var button = form.querySelector("button[type='submit']");
    var codeField = form.elements.promotion_code;
    var submitting = false;

    var dateInput = form.elements.preferred_date;
    if (dateInput) {
      var today = new Date();
      dateInput.min = today.getFullYear()
        + "-" + String(today.getMonth() + 1).padStart(2, "0")
        + "-" + String(today.getDate()).padStart(2, "0");
    }

    /* Build the menu from the shared catalog. Existing markup remains a useful
       no-JavaScript fallback, while new catalog promotions automatically join
       the same booking and submission flow. */
    var requested = (new URLSearchParams(window.location.search).get("code") || "").trim().toUpperCase();
    // Old direct quote links must not select an unrelated package; these three
    // offers need the dedicated form to capture the small vacant-unit scope.
    var requestedOffer = special(requested);
    if (requestedOffer && requestedOffer.kind === "move") {
      window.location.replace("/move-cleaning-specials" + window.location.search + "#request");
      return;
    }
    var retiredOffer = form.querySelector("[data-retired-offer]");
    if (retiredOffer && requested === "CARPET431") retiredOffer.hidden = false;

    if (codeField && codeField.options) {
      var selectedCode = codeField.value;
      codeField.innerHTML = "";
      pricing.specials.filter(function (listed) {
        return listed.kind !== "move" && (listed.code !== "CARPET159" || requested === "CARPET159");
      }).forEach(function (listed) {
        var option = document.createElement("option");
        option.value = listed.code;
        option.textContent = listed.code + " — " + listed.name + " · " +
          formatPrice(listed.price + (pricing.environmentalFee ?? 25)) + " total before extras";
        codeField.appendChild(option);
      });
      if (hasOption(selectedCode)) codeField.value = selectedCode;
    }

    function hasOption(code) {
      if (!codeField || !codeField.options) return false;
      return Array.prototype.some.call(codeField.options, function (option) {
        return option.value === code;
      });
    }

    /* A "Book This Special" button is just a link to this page carrying its
       own code, which is what attaches the right offer to the request. */
    if (requested && codeField && hasOption(requested)) {
      codeField.value = requested;
    }

    function currentOffer() {
      return (codeField && special(codeField.value))
        || entryCarpetSpecial
        || (pricing.specials && pricing.specials[0])
        || null;
    }

    function setHidden(name, value) {
      var field = form.elements[name];
      if (field) field.value = value;
    }

    function setStatus(message) {
      if (!status) return;
      status.textContent = message || "";
      status.hidden = !message;
    }

    /*
     * A control the customer cannot see must never be the thing that stops the
     * form. A hidden number input left at 0 while its markup says min="1" is
     * invalid for as long as it is on the page, and the browser then refuses to
     * submit while showing nothing at all: there is no visible field to point
     * the message at, and the submit event never fires. That is what made
     * "Book This Special" look dead — the offer the customer filled in was
     * fine, and a counter belonging to a different offer was quietly vetoing
     * it. Clearing the floor on the counters that are not in play is what keeps
     * the form sendable, and it is re-asserted on every click because it has to
     * be true at the moment the browser validates.
     */
    function relaxIdleQuantities() {
      form.querySelectorAll("[data-quantity-group]").forEach(function (group) {
        var field = form.elements[group.dataset.quantityGroup];
        if (!field || !group.hidden) return;
        field.required = false;
        field.min = "0";
        if (toCount(field.value) <= 0) field.value = "0";
      });
    }

    /*
     * Point the page at the selected offer: its card, its terms, what it
     * includes, and the one quantity it is counted in. The quantities it is
     * not counted in are zeroed, their required flag dropped and their minimum
     * cleared, so a carpet request never carries a stray HVAC count and a
     * hidden counter can never block submission.
     */
    function applyOffer() {
      var offer = currentOffer();
      if (!offer) return;
      var quantities = specialQuantities(offer);

      document.querySelectorAll("[data-quote-offer]").forEach(function (block) {
        block.dataset.special = offer.code;
      });
      renderSpecials(document);

      document.querySelectorAll("[data-quote-code]").forEach(function (element) {
        element.textContent = offer.code;
      });

      /* How areas are counted only applies to the carpet specials. */
      document.querySelectorAll("[data-quote-carpet-only]").forEach(function (element) {
        element.hidden = offer.kind !== "carpet" && offer.kind !== "combo";
      });

      document.querySelectorAll("[data-quote-includes-card]").forEach(function (element) {
        element.hidden = !offer.includes || !offer.includes.length;
      });

      form.querySelectorAll("[data-quantity-group]").forEach(function (group) {
        var name = group.dataset.quantityGroup;
        var field = form.elements[name];
        var quantity = quantities.find(function (listed) { return listed && listed.field === name; });
        var active = Boolean(quantity);

        group.hidden = !active;
        if (!field) return;

        if (active) {
          /* The counter in play is required and counts from one: an offer for
             nothing is not an offer, and the field is on screen, so the browser
             can show the customer exactly what it wants. */
          field.required = true;
          field.min = "1";
          if (quantity.max) field.max = String(quantity.max);
          field.value = String(quantity.included || 1);
        } else {
          field.required = false;
          field.min = "0";
          field.value = "0";
        }
      });
    }

    /* Keeps the visible figure and the hidden fields that get submitted in
       step with each other, so the estimate in the submission is the estimate
       the customer was looking at when they sent it. */
    function sync() {
      var offer = currentOffer();
      if (!offer) return { lines: [], total: 0 };
      var quantities = specialQuantities(offer);
      var quantity = quantities[0];
      var field = quantity.field ? form.elements[quantity.field] : null;
      /* An offer whose counter is not on this page — a flat-rate promotion, or
         one naming a quantity the markup has no control for — is still priced
         and still bookable, at the quantity its own catalog record includes. */
      var count = field ? toCount(field.value) : (quantity.included || 1);
      var secondary = quantities[1] && form.elements[quantities[1].field]
        ? toCount(form.elements[quantities[1].field].value)
        : 0;
      var result = specialEstimate(offer, count, secondary);
      if (result.lines.length) {
        result.lines.push({ label: "Environmental fee", detail: "Per order", total: (pricing.environmentalFee ?? 25) });
        result.total = toCents(result.total + (pricing.environmentalFee ?? 25));
      }

      document.querySelectorAll("[data-quote-total]").forEach(function (element) {
        element.textContent = formatPrice(result.total);
      });

      document.querySelectorAll("[data-quote-breakdown]").forEach(function (list) {
        list.innerHTML = "";

        if (!result.lines.length) {
          var empty = document.createElement("li");
          empty.className = "estimate-empty";
          empty.textContent = "Enter the number of " + quantity.noun + " to see the figure.";
          list.appendChild(empty);
          return;
        }

        result.lines.forEach(function (line) {
          var item = document.createElement("li");
          var description = document.createElement("span");
          var value = document.createElement("strong");
          description.textContent = line.label + " · " + line.detail;
          value.textContent = formatPrice(line.total);
          item.append(description, value);
          list.appendChild(item);
        });
      });

      var depositNote = form.querySelector("[data-five-deposit]");
      if (depositNote) depositNote.textContent = result.lines.length
        ? formatPrice(result.total) + " total including the environmental fee. 20% deposit: " +
          formatPrice(Math.ceil(Math.round(result.total * 100) * 20 / 100) / 100) + "."
        : "";
      setHidden("planning_estimate", formatPrice(result.total));
      setHidden("estimate_breakdown", result.lines.map(function (line) {
        return line.label + ": " + formatPrice(line.total);
      }).join("; ") || "No quantity entered");
      setHidden("pricing_version", pricing.version);
      setHidden("promotion_name", offer.name);
      setHidden("promotion_quantity", offer.kind === "combo" ? "1" : String(count));
      setHidden("promotion_quantity_label", offer.kind === "combo" ? "Combined appointment" : quantity.label);
      setHidden("notes", form.elements.job_description ? form.elements.job_description.value : "");

      return result;
    }

    form.addEventListener("input", sync);
    form.addEventListener("change", function (event) {
      if (codeField && event.target === codeField) applyOffer();
      sync();
    });

    /* Validation that fails has to say so. The browser points at the first
       visible control itself; this puts the reason in the page as well, so a
       customer who scrolled past it is not left looking at a button that
       appears to do nothing. */
    form.addEventListener("invalid", function (event) {
      setStatus("Please complete the highlighted fields, then send again.");
      if (event.target === firstInvalidControl(form) && isVisible(event.target)) {
        try {
          event.target.scrollIntoView({ block: "center" });
        } catch (error) {
          event.target.scrollIntoView();
        }
      }
    }, true);

    /* Runs before the browser validates, which is the only moment left to make
       sure nothing invisible is holding the form back. */
    if (button) button.addEventListener("click", relaxIdleQuantities);

    form.addEventListener("submit", function (event) {
      /* Without JavaScript this listener never runs and the browser posts the
         form the ordinary way: Netlify still records the submission, the
         promotion_code select carries the offer, and the action attribute
         carries the visitor to the confirmation page. */
      event.preventDefault();
      if (submitting) return;

      /* Belt and braces: the submit event only fires on a valid form, but a
         programmatic submit() skips validation entirely, and a request that is
         missing the customer's phone number is worse than one that is refused.
         reportValidity both re-checks and shows the browser's own message. */
      relaxIdleQuantities();
      var validate = form.reportValidity || form.checkValidity;
      if (typeof validate === "function" && !validate.call(form)) {
        setStatus("Please complete the highlighted fields, then send again.");
        return;
      }

      submitting = true;

      /* Normalise the count once, at the point of sending, rather than on
         every keystroke — rewriting the field as it is typed makes it fiddly
         to clear and retype. */
      var offer = currentOffer();
      specialQuantities(offer).forEach(function (quantity) {
        var countField = quantity && quantity.field ? form.elements[quantity.field] : null;
        if (countField) countField.value = String(toCount(countField.value));
      });

      var result = sync();
      var original = button ? button.textContent : "";
      if (button) {
        button.disabled = true;
        button.textContent = "Sending…";
      }
      setStatus("");

      netlifySubmit(form).then(function () {
        if (panel) panel.hidden = true;
        if (confirmation) {
          confirmation.querySelectorAll("[data-quote-total]").forEach(function (element) {
            element.textContent = formatPrice(result.total);
          });
          confirmation.hidden = false;
          confirmation.setAttribute("tabindex", "-1");
          confirmation.focus();
          confirmation.scrollIntoView({ block: "start" });
        } else {
          setStatus("Request received. We will be in touch to confirm the scope.");
        }
      }).catch(function (error) {
        /* Never fail silently: the button comes back, the reason is on the
           page, and there is a way to reach us that does not depend on it. */
        submitting = false;
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
        setStatus("That did not send — please try again, or call (404) 716-2720 and quote "
          + offer.code + ".");
        if (window.console && window.console.error) window.console.error(error);
      });
    });

    applyOffer();
    sync();
    setStatus("");
  }

  /* --------------------------------------------- move-cleaning promotions */

  function setupMovePromotionForm() {
    var form = document.querySelector("[data-move-promotion-form]");
    if (!form || !pricing) return;

    var panel = document.querySelector("[data-move-promotion-panel]");
    var confirmation = document.querySelector("[data-move-promotion-confirmation]");
    var status = form.querySelector("[data-move-promotion-status]");
    var button = form.querySelector("button[type='submit']");
    var submitting = false;
    var secureCheckout = Boolean(document.querySelector("script[src*='/assets/general-deposit.js']"));
    var scopeStatus = document.querySelector("[data-move-scope-status]");

    function scopeValue(name) {
      var field = form.elements[name];
      return field ? String(field.value || "").trim() : "";
    }

    function scopeNeedsQuote(offer) {
      var bedrooms = scopeValue("bedrooms");
      var bathrooms = scopeValue("bathrooms");
      var sqft = scopeValue("approximate_square_footage");
      var carpeted = scopeValue("carpeted_areas");
      var condition = scopeValue("property_condition");
      if (!bedrooms || !bathrooms || !sqft || !carpeted || !condition) return true;
      return Number(bedrooms) > 1 || Number(bathrooms) > 1 || Number(sqft) > 1000
        || (offer.code === "MOVE599" && Number(carpeted) > 3)
        || condition !== "Light" && condition !== "Moderate"
        || scopeValue("property_ready") !== "Yes"
        || scopeValue("scope_extras") !== "No";
    }

    var requestedCode = new URLSearchParams(window.location.search).get("code");
    if (requestedCode) {
      var requestedOption = form.querySelector(
        "input[name='promotion_code'][value='" + requestedCode.toUpperCase().replace(/[^A-Z0-9]/g, "") + "']"
      );
      if (requestedOption) requestedOption.checked = true;
    }

    var dateInput = form.elements.preferred_date;
    if (dateInput) {
      var today = new Date();
      dateInput.min = today.getFullYear()
        + "-" + String(today.getMonth() + 1).padStart(2, "0")
        + "-" + String(today.getDate()).padStart(2, "0");
    }

    function selectedOffer() {
      var selected = form.querySelector("input[name='promotion_code']:checked");
      return selected ? special(selected.value) : null;
    }

    function setHidden(name, value) {
      var field = form.elements[name];
      if (field) field.value = value;
    }

    function setStatus(message) {
      if (!status) return;
      status.textContent = message || "";
      status.hidden = !message;
    }

    function sync() {
      var offer = selectedOffer();
      if (!offer) return;
      var formatted = formatPrice(offer.price + (pricing.environmentalFee ?? 25));
      var quoteOnly = scopeNeedsQuote(offer);
      form.dataset.moveQuoteOnly = String(quoteOnly);
      if (button && secureCheckout && !submitting) {
        button.textContent = quoteOnly ? "Request my planning estimate" : "Continue to secure deposit";
      }
      if (scopeStatus) scopeStatus.textContent = quoteOnly
        ? "We will confirm a tailored quote before requesting any deposit if the property details are incomplete or exceed the small-unit scope."
        : "Your entries fit the starting scope. You can continue to a secure 20% Clover deposit; we confirm final work and timing with you.";
      var breakdown = offer.name + " (" + offer.code + ") — starting planning estimate: " + formatted + " including environmental fee"
        + (quoteOnly ? "; custom quote required before deposit" : "");
      setHidden("notes", "Vacant, cleared, utilities on: " + (scopeValue("property_ready") || "unspecified")
        + "; extra services: " + (scopeValue("scope_extras") || "unspecified")
        + (quoteOnly ? "; custom quote required before deposit." : "."));

      setHidden("promotion_name", offer.name);
      setHidden("promotion_quantity", "1");
      setHidden("promotion_quantity_label", "Cleaning package");
      setHidden("planning_estimate", formatted);
      setHidden("estimate_breakdown", breakdown);
      setHidden("pricing_version", pricing.version);

      document.querySelectorAll("[data-move-selected-name]").forEach(function (element) {
        element.textContent = offer.name;
      });
      document.querySelectorAll("[data-move-selected-code]").forEach(function (element) {
        element.textContent = offer.code;
      });
      document.querySelectorAll("[data-move-selected-price]").forEach(function (element) {
        element.textContent = formatted;
      });
      var totalCents = Math.round((offer.price + (pricing.environmentalFee ?? 25)) * 100);
      document.querySelectorAll("[data-move-selected-deposit]").forEach(function (element) {
        element.textContent = formatPrice(Math.ceil(totalCents * 20 / 100) / 100);
      });
    }

    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
    form.addEventListener("invalid", function (event) {
      setStatus("Please complete the highlighted fields, then send again.");
      if (event.target === firstInvalidControl(form) && isVisible(event.target)) {
        event.target.scrollIntoView({ block: "center" });
      }
    }, true);

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (submitting || !form.reportValidity()) return;

      sync();
      submitting = true;
      setStatus("Sending your request…");
      if (button) {
        button.disabled = true;
        button.textContent = "Sending…";
      }

      netlifySubmit(form).then(function () {
        setStatus("");
        if (panel) panel.hidden = true;
        if (confirmation) {
          confirmation.hidden = false;
          confirmation.scrollIntoView({ block: "start" });
        } else {
          window.location.href = form.action || "/thank-you";
        }
      }).catch(function () {
        submitting = false;
        setStatus("We could not send the request. Please try again or call (404) 716-2720.");
        if (button) {
          button.disabled = false;
          button.textContent = "Request my planning estimate";
        }
      });
    });

    sync();
  }

  /* -------------------------------------------------------------- interface */

  function setupNavigation() {
    var toggle = document.querySelector("[data-menu-toggle]");
    var menu = document.querySelector("[data-menu]");
    if (!toggle || !menu) return;

    toggle.addEventListener("click", function () {
      var open = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!open));
      menu.classList.toggle("is-open", !open);
    });

    menu.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        toggle.setAttribute("aria-expanded", "false");
        menu.classList.remove("is-open");
      });
    });
  }

  /* Before / after reveal slider. The range input keeps it keyboard-operable. */
  function setupCompareSliders() {
    document.querySelectorAll("[data-compare]").forEach(function (widget) {
      var range = widget.querySelector(".compare-range");
      if (!range) return;

      function paint() {
        widget.style.setProperty("--compare-pos", range.value + "%");
      }

      range.addEventListener("input", paint);
      paint();
    });
  }

  /* The shared promotion maths, exposed under one name so it can be exercised
     without a browser and so anything added later reads the same catalog
     rather than re-deriving a price of its own. */
  window.DCA_BOOKING = {
    special: special,
    specialQuantity: specialQuantity,
    specialEstimate: specialEstimate,
    formatPrice: formatPrice
  };

  renderPrices();
  setupNavigation();
  setupCompareSliders();
  setupClearDraft();
  setupStepForm();
  setupReviewForm();
  setupQuoteForm();
  setupMovePromotionForm();
  setupSummaryOnly();
})();
