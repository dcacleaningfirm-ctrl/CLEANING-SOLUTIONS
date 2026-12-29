// DCA Cleaning — shared Meta + Google measurement bootstrap.
//
// Loads measurement for customer-facing pages, preserves campaign attribution
// during the visit, records phone-contact intent, and fires real funnel events.
(function () {
  "use strict";

  // Install the BBB container only on public marketing and booking routes.
  if (/^\/(?:$|[a-z0-9-]+(?:\.html)?\/?$|(?:book|areas|communities)\/)/i.test(location.pathname) &&
      !/^\/(?:manager|pay|api|native|admin|staff|tools)(?:[/.]|$)/i.test(location.pathname)) {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    var bbb = document.createElement("script");
    bbb.async = true;
    bbb.src = "https://www.googletagmanager.com/gtm.js?id=GTM-KFT6QR3F";
    document.head.appendChild(bbb);
  }

  window.dcaContinueToDeposit = function (data) {
    var navigate = function () {
      if (navigated) return;
      navigated = true;
      location.assign(data.paymentUrl);
    };
    var navigated = false;
    try {
      var key = "dca-booking-reported-" + data.jobId;
      if (sessionStorage.getItem(key)) return navigate();
      sessionStorage.setItem(key, "1");
    } catch (error) {}
    setTimeout(navigate, 900);
    window.dataLayer.push({ event: "dca_booking_request", booking_id: data.jobId,
      eventCallback: navigate, eventTimeout: 800 });
  };

  var GOOGLE_ADS_ID = "AW-18304171342";
  var GA4_ID = "G-HK9LGE14TK";
  var ATTRIBUTION_KEY = "dca-marketing-attribution";
  var ATTRIBUTION_FIELDS = [
    "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
    "gclid", "fbclid"
  ];

  function readAttribution() {
    var current = {};
    var params = new URLSearchParams(window.location.search);
    ATTRIBUTION_FIELDS.forEach(function (key) {
      var value = params.get(key);
      if (value) current[key] = value.slice(0, 200);
    });

    if (!Object.keys(current).length && document.referrer) {
      try {
        var host = new URL(document.referrer).hostname.toLowerCase();
        if (host === "citylocalpro.com" || host === "www.citylocalpro.com") {
          current = { utm_source: "citylocal", utm_medium: "referral", utm_campaign: "business_listing" };
        } else if (["chatgpt.com", "www.chatgpt.com", "chat.openai.com"].indexOf(host) >= 0) {
          current = { utm_source: "chatgpt", utm_medium: "referral", utm_campaign: "chatgpt_referral" };
        }
      } catch (error) {}
    }

    try {
      var saved = Object.keys(current).length ? {} : JSON.parse(window.sessionStorage.getItem(ATTRIBUTION_KEY) || "{}");
      Object.keys(saved).forEach(function (key) {
        if (!current[key]) current[key] = saved[key];
      });
      if (Object.keys(current).length) {
        window.sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(current));
      }
    } catch (error) {}

    return current;
  }

  var attribution = readAttribution();

  // Covers native submissions and the shared estimate form's FormData serializer.
  document.addEventListener("formdata", function (event) {
    if (event.target.name !== "quick-estimate") return;
    ["utm_source", "utm_campaign"].forEach(function (key) {
      if (attribution[key]) event.formData.set(key, attribution[key]);
    });
  }, true);

  // ------------------------------------------------------------------ Meta
  (function (f, b, e, v, n, t, s) {
    if (f.fbq) return;
    n = f.fbq = function () {
      n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
    };
    if (!f._fbq) f._fbq = n;
    n.push = n;
    n.loaded = !0;
    n.version = "2.0";
    n.queue = [];
    t = b.createElement(e);
    t.async = !0;
    t.src = v;
    s = b.getElementsByTagName(e)[0];
    s.parentNode.insertBefore(t, s);
  })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");

  fbq("init", "1000652526109538");
  fbq("init", "27416224901380695");
  fbq("track", "PageView");

  // --------------------------------------------------------------- Google
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () {
    window.dataLayer.push(arguments);
  };

  var existingGoogleTag = document.querySelector('script[src*="googletagmanager.com/gtag/js"]');
  if (!existingGoogleTag) {
    window.gtag("js", new Date());
    var googleScript = document.createElement("script");
    googleScript.async = true;
    googleScript.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(GOOGLE_ADS_ID);
    document.head.appendChild(googleScript);
    window.gtag("config", GOOGLE_ADS_ID);
  }

  window.gtag("config", GA4_ID);

  function marketingParams(extra) {
    var params = {};
    Object.keys(attribution || {}).forEach(function (key) {
      params[key] = attribution[key];
    });
    Object.keys(extra || {}).forEach(function (key) {
      params[key] = extra[key];
    });
    return params;
  }

  // Private DCA funnel measurement: deliberately separate from third-party
  // conversion tracking. No raw URL, referrer, click ID, contact fields,
  // phone number or session token is submitted to the first-party endpoint.
  var funnelScope = null;
  var funnelSent = {};
  var FUNNEL_SESSION = "dca-funnel-session-v1";
  var FUNNEL_SCOPE = "dca-funnel-scope-v1";
  var FUNNEL_SENT = "dca-funnel-sent-v1";

  function privateFunnelAllowed() {
    return location.origin === "https://www.dcacleaningsolutions.com" &&
      !/^\/(?:manager|pay|api|native|admin|staff|tools|deposit-receipt|thank-you)(?:[/.]|$)/i.test(location.pathname) &&
      window.crypto && window.crypto.subtle && typeof window.crypto.getRandomValues === "function" &&
      typeof window.TextEncoder === "function" &&
      !navigator.globalPrivacyControl && navigator.doNotTrack !== "1" && window.doNotTrack !== "1";
  }

  function funnelClassify(params) {
    var source = String(params.get("utm_source") || "").trim().toLowerCase().replace(/[+_-]+/g, " ");
    var medium = String(params.get("utm_medium") || "").trim().toLowerCase().replace(/[+_-]+/g, " ");
    var campaign = String(params.get("utm_campaign") || "").trim().toLowerCase();
    var paid = /^(?:cpc|ppc|paid(?: social| search)?|display|sem|cpm)$/.test(medium);
    // A click ID is a tag, not a provider-confirmed paid/billed click.
    function click(name) {
      var v = params.get(name) || "";
      return /^[A-Za-z0-9_.~-]{8,240}$/.test(v) ? name + ":" + v : "";
    }
    var googleClick = click("gclid") || click("gbraid") || click("wbraid");
    var metaClick = click("fbclid");
    var google = source === "google" || source === "google ads" || source === "adwords";
    var meta = /^(?:facebook|instagram|meta|fb|ig|meta ads|facebook ads|instagram ads)$/.test(source);
    if (googleClick || source === "google ads" || source === "adwords" || (google && paid)) {
      return { source: campaign === "bbb" ? "Google Ads — BBB tagged" : "Google Ads — other or unspecified", paid: true, id: googleClick };
    }
    if (meta && (paid || / ads$/.test(source))) return { source: "Meta Ads — paid tagged", paid: true, id: metaClick };
    if (/^(?:chatgpt|chatgpt\.com|chat gpt|chat\.openai\.com|www\.chatgpt\.com)$/.test(source)) return { source: "ChatGPT referral", paid: false, id: "" };
    if (paid) return { source: "Other paid tagged", paid: true, id: "" };
    if (google && medium === "organic") return { source: "Google organic tagged", paid: false, id: "" };
    if (meta || metaClick) return { source: "Meta referral tagged (paid unconfirmed)", paid: false, id: metaClick };
    if (source === "citylocal" || source === "citylocal101" || source === "citylocalpro") return { source: "CityLocal referral", paid: false, id: "" };
    if (source === "square" && medium === "referral") return { source: "Square turnover referral", paid: false, id: "" };
    return { source: "Other or untagged website", paid: false, id: "" };
  }

  function hex(bytes) {
    return Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
  }

  function sessionToken() {
    var session = "";
    try { session = sessionStorage.getItem(FUNNEL_SESSION) || ""; } catch (error) {}
    if (!/^[a-f0-9]{32}$/.test(session)) {
      session = hex(window.crypto.getRandomValues(new Uint8Array(16)));
      try { sessionStorage.setItem(FUNNEL_SESSION, session); } catch (error) {}
    }
    return session;
  }

  function trackPrivateFunnel(kind, scope) {
    if (!scope || (kind === "paid_arrival" && !scope.paid)) return;
    var key = kind + ":" + scope.key;
    if (funnelSent[key]) return;
    try {
      var prior = JSON.parse(sessionStorage.getItem(FUNNEL_SENT) || "[]");
      if (Array.isArray(prior) && prior.indexOf(key) !== -1) return;
    } catch (error) {}
    funnelSent[key] = true;
    // Best effort, never block tel navigation or booking completion.
    fetch("/api/source-funnel-event", {
      method: "POST", credentials: "omit", cache: "no-store", keepalive: true,
      referrerPolicy: "no-referrer", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: kind, source: scope.source, key: scope.key })
    }).then(function (response) {
      if (!response.ok) return;
      // Avoid duplicate requests/execution on every page refresh in this
      // browser; durable server dedupe still handles other tabs/retries.
      try {
        var sent = JSON.parse(sessionStorage.getItem(FUNNEL_SENT) || "[]");
        if (!Array.isArray(sent)) sent = [];
        if (sent.indexOf(key) === -1) sent.push(key);
        sessionStorage.setItem(FUNNEL_SENT, JSON.stringify(sent.slice(-32)));
      } catch (error) {}
    }).catch(function () {});
  }

  function setupPrivateFunnel() {
    if (!privateFunnelAllowed()) return;
    try {
      var params = new URLSearchParams(location.search);
      var explicitlyTagged = ["utm_source", "utm_medium", "utm_campaign", "gclid", "gbraid", "wbraid", "fbclid"].some(function (k) { return params.has(k); });
      var referralOnly = !explicitlyTagged && attribution.utm_source === "chatgpt";
      if (referralOnly) { params.set("utm_source", "chatgpt"); params.set("utm_medium", "referral"); }
      var direct = funnelClassify(params);
      var saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(FUNNEL_SCOPE) || "null"); } catch (error) {}
      if (!explicitlyTagged && !referralOnly && saved && /^[a-f0-9]{64}$/.test(saved.key || "") && typeof saved.source === "string") {
        // Subsequent untagged navigation retains acquisition evidence for tap
        // intent, without counting another arrival for the same visit.
        funnelScope = Promise.resolve(saved);
        return;
      }
      var material = direct.id ? "click:" + direct.id : "session:" + sessionToken() + ":" + direct.source;
      funnelScope = window.crypto.subtle.digest("SHA-256", new window.TextEncoder().encode("dca-funnel-v1:" + material)).then(function (hash) {
        var scope = { source: direct.source, paid: direct.paid, key: hex(new Uint8Array(hash)) };
        try { sessionStorage.setItem(FUNNEL_SCOPE, JSON.stringify(scope)); } catch (error) {}
        if (explicitlyTagged && scope.paid) trackPrivateFunnel("paid_arrival", scope);
        return scope;
      }).catch(function () { return null; });
    } catch (error) {}
  }

  function trackPhoneClicks() {
    document.addEventListener("click", function (event) {
      var link = event.target && event.target.closest ? event.target.closest('a[href^="tel:"]') : null;
      if (!link) return;

      // A trusted browser tap is contact intent only; this endpoint cannot
      // create a lead or send any ad conversion. Preserve existing ad tags.
      if (event.isTrusted && funnelScope) {
        funnelScope.then(function (scope) { trackPrivateFunnel("phone_tap", scope); }).catch(function () {});
      }

      var number = String(link.getAttribute("href") || "").replace(/[^0-9]/g, "");
      // Keep the historical office-number dimension stable after URL normalization.
      if (number === "14704853123") number = "4704853123";
      var params = marketingParams({
        contact_method: "phone",
        phone_number: number,
        link_url: link.href,
        page_path: window.location.pathname
      });

      try {
        if (typeof window.gtag === "function") window.gtag("event", "phone_click", params);
      } catch (error) {}

      try {
        if (typeof window.fbq === "function") {
          window.fbq("track", "Contact", {
            content_category: "phone",
            content_name: "Phone call click"
          });
        }
      } catch (error) {}
    }, true);
  }

  function bookingReference() {
    var key = "dca-paid-booking-ref";
    try {
      var existing = window.sessionStorage.getItem(key);
      if (existing) return existing;
      var created = window.crypto && typeof window.crypto.randomUUID === "function"
        ? window.crypto.randomUUID().replace(/-/g, "_")
        : "web_" + Date.now() + "_" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
      window.sessionStorage.setItem(key, created);
      return created;
    } catch (error) {
      return "web_" + Date.now() + "_" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }
  }

  function formValue(form, name) {
    return form.elements && form.elements[name] ? String(form.elements[name].value || "").trim() : "";
  }

  // The first paid campaign sends customers directly to CARPET199. Intercept
  // that one offer before the ordinary Netlify form handler, create the DCA Pro
  // Manager job, and send the customer to the secure Clover deposit page. If
  // the deposit endpoint is unavailable, fall back to the normal Netlify form
  // submit so the lead is never lost.
  function installCarpetDepositFunnel() {
    document.addEventListener("submit", function (event) {
      var form = event.target;
      if (!form || !form.matches || !form.matches("[data-quote-form]")) return;

      var code = formValue(form, "promotion_code").toUpperCase();
      var areas = Number(formValue(form, "carpet_rooms") || 0);
      if (code !== "CARPET199" || !isFinite(areas) || areas < 1 || areas > 5) return;

      event.preventDefault();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();

      var button = form.querySelector('button[type="submit"]');
      var original = button ? button.textContent : "";
      if (button) {
        button.disabled = true;
        button.textContent = "Preparing secure deposit…";
      }

      var payload = {
        bookingRef: bookingReference(),
        promotionCode: code,
        areas: areas,
        customerName: formValue(form, "customer_name"),
        phone: formValue(form, "phone"),
        email: formValue(form, "email"),
        address: formValue(form, "service_address"),
        city: formValue(form, "city"),
        state: formValue(form, "state") || "GA",
        zip: formValue(form, "zip_code"),
        preferredDate: formValue(form, "preferred_date"),
        preferredTime: formValue(form, "preferred_time"),
        attribution: attribution
      };

      try {
        if (typeof window.gtag === "function") {
          window.gtag("event", "begin_checkout", marketingParams({
            currency: "USD",
            value: 199,
            promotion_code: "CARPET199"
          }));
        }
      } catch (error) {}

      var photoPreparation = window.DCAPropertyPhotos ? window.DCAPropertyPhotos.prepare(form,{phone:payload.phone,email:payload.email,bookingRef:payload.bookingRef}) : Promise.resolve(null);
      photoPreparation.then(function(photos){
        if(photos){payload.propertyPhotoToken=photos.token;payload.propertyPhotoRef=photos.requestRef;}
        return fetch("/api/web-booking-deposit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      })
        .then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (data) {
            if (!response.ok || !data.paymentUrl) throw new Error(data.error || "Deposit checkout unavailable");
            return data;
          });
        })
        .then(function (data) {
          window.dcaContinueToDeposit(data);
        })
        .catch(function (error) {
          if (button) {
            button.disabled = false;
            button.textContent = original;
          }
          // A failed service-area check must not silently become an accepted
          // order through the old Netlify form submission path.
          var message = form.querySelector("[data-quote-status]");
          if (message) {
            message.textContent = (error && error.message ? error.message : "Booking is unavailable") +
              " Please call DCA at (470) 485-3123 if you think your address is within our service area.";
            message.hidden = false;
          }
        });
    }, true);
  }

  // ------------------------------------------------------ conversion helper
  function parseMoney(value) {
    var number = Number(String(value || "").replace(/[^0-9.-]/g, ""));
    return isFinite(number) && number > 0 ? number : 0;
  }

  function stableTxnId(prefix) {
    var key = "dca-conversion-id:" + prefix + ":" + window.location.pathname + window.location.search;
    try {
      var existing = window.sessionStorage.getItem(key);
      if (existing) return existing;
      var created = prefix + "-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
      window.sessionStorage.setItem(key, created);
      return created;
    } catch (error) {
      return prefix + "-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
    }
  }

  function fireThankYouConversion() {
    if (window.location.pathname !== "/thank-you" && window.location.pathname !== "/thank-you.html") return;
    if (typeof window.trackConversion !== "function") return;

    var params = new URLSearchParams(window.location.search);
    var type = (params.get("type") || "").toLowerCase();
    var referrerPath = "";

    try {
      referrerPath = document.referrer ? new URL(document.referrer).pathname : "";
    } catch (error) {}

    if (!type) {
      if (/^\/contact(?:\.html)?$/.test(referrerPath)) type = "lead";
      else if (/^\/book(?:\/|$)/.test(referrerPath)
        || /^\/quote(?:\.html)?$/.test(referrerPath)
        || /^\/move-cleaning-specials(?:\.html)?$/.test(referrerPath)) type = "booking";
    }

    if (type !== "lead" && type !== "booking") return;

    var value = parseMoney(params.get("value"));
    var name = params.get("service") || params.get("code")
      || (type === "booking" ? "Website booking request" : "Website contact request");
    var txnId = params.get("tid") || stableTxnId(type);

    window.trackConversion(type, value, name, txnId);
  }

  function observeInlineConfirmation(selector, formSelector, nameBuilder) {
    var confirmation = document.querySelector(selector);
    var form = document.querySelector(formSelector);
    if (!confirmation || !form || typeof MutationObserver !== "function") return;

    var fired = false;
    function maybeFire() {
      if (fired || confirmation.hidden || typeof window.trackConversion !== "function") return;
      fired = true;

      var value = 0;
      if (form.elements && form.elements.planning_estimate) {
        value = parseMoney(form.elements.planning_estimate.value);
      }
      if (!value) {
        var shown = confirmation.querySelector("[data-quote-total], [data-move-promotion-total], [data-estimate-total]");
        if (shown) value = parseMoney(shown.textContent);
      }

      var name = nameBuilder(form);
      window.trackConversion("booking", value, name, stableTxnId("booking-inline"));
    }

    new MutationObserver(maybeFire).observe(confirmation, {
      attributes: true,
      attributeFilter: ["hidden"]
    });
    maybeFire();
  }

  function setupConversions() {
    fireThankYouConversion();

    observeInlineConfirmation(
      "[data-quote-confirmation]",
      "[data-quote-form]",
      function (form) {
        var code = form.elements && form.elements.promotion_code ? form.elements.promotion_code.value : "";
        return code ? "Special request " + code : "Website special request";
      }
    );

    observeInlineConfirmation(
      "[data-move-promotion-confirmation]",
      "[data-move-promotion-form]",
      function () { return "Move cleaning request"; }
    );
  }

  setupPrivateFunnel();
  trackPhoneClicks();
  installCarpetDepositFunnel();

  var conversionScript = document.createElement("script");
  conversionScript.src = "/conversions.js";
  conversionScript.defer = true;
  conversionScript.onload = setupConversions;
  document.head.appendChild(conversionScript);
})();
