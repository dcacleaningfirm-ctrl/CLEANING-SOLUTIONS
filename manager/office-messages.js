(function () {
  "use strict";
  var token = 0;
  var active = false;
  var authLost = null;
  var page = 1;
  var phone = "";
  var request = null;
  var transportFilter = "", referralFilter = "";
  var referralOptions = [["unknown","Unknown / not confirmed"], ["city_wide","City Wide"], ["vendor","Vendor / property management"], ["google_business","Google Business Profile"], ["bbb_google_ads","BBB-managed Google Ads"], ["google_ads","Other Google Ads"], ["meta","Meta (Facebook / Instagram)"], ["erick","Erick"], ["website","Website"], ["customer_referral","Customer referral"], ["other","Other confirmed referral"]];
  var evidenceOptions = [["contact_stated","Contact explicitly stated source"], ["vendor_record","Checked vendor request / work-order or referral record"], ["campaign_record","Checked campaign or website referral record"]];
  var transportOptions = [["voice_inbound","Inbound — checked in Google Voice"], ["forwarded_inbound","Inbound — copied from forwarded message notification"], ["voice_outbound","Outbound — checked in Google Voice"]];
  function labelFor(options, value) {
    var found = options.find(function (pair) { return pair[0] === value; });
    return found ? found[1] : "";
  }
  function pick(options) {
    var select = el("select");
    options.forEach(function(pair) { var opt = el("option",pair[1]); opt.value=pair[0]; select.append(opt); });
    return select;
  }
  function host() { return document.getElementById("view-messages"); }
  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function clear() {
    active = false;
    token++;
    if (request) request.abort();
    request = null;
    authLost = null;
    page = 1;
    phone = ""; transportFilter = ""; referralFilter = "";
    var root = host();
    if (root) root.replaceChildren();
  }
  function field(label, input) {
    var wrap = el("label", null, "field");
    wrap.append(el("span", label), input);
    return wrap;
  }
  function button(text, type) {
    var b = el("button", text, "btn btn-ghost btn-sm");
    b.type = type || "button";
    return b;
  }
  function responseError(data, status) {
    if (status === 401 || status === 403) {
      var callback = authLost;
      if (status === 401 && callback) { clear(); callback(); }
      else { clear(); host().append(el("p", "Business messages are limited to the owner and authorized Admin.", "empty")); }
      return null;
    }
    return data.error || "Could not load business messages.";
  }
  async function fetchJson(path, options) {
    var response = await fetch("/api/office-messages" + path, Object.assign({credentials: "same-origin", cache: "no-store"}, options));
    return { status: response.status, ok: response.ok, data: await response.json() };
  }
  // This is an official Google Voice browser navigation, not an API call:
  // the observed conversation URL has itemId=t.<canonical phone>. The user
  // still needs their own authorized Google Voice session and must verify
  // the recipient and the office line before manually sending.
  function voiceConversationHref(peerPhone) {
    if (!/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(peerPhone) || peerPhone === "+14704853123") return null;
    return "https://voice.google.com/u/0/messages?itemId=" + encodeURIComponent("t." + peerPhone);
  }
  function addReplyControls(entry, row, own, logReply) {
    var href = voiceConversationHref(row.peerPhone);
    if (!href) return;
    var prepare = button("Reply in Google Voice");
    prepare.setAttribute("aria-expanded", "false");
    var panel = el("div");
    panel.hidden = true;
    entry.append(prepare, panel);
    prepare.addEventListener("click", async function () {
      if (!active || token !== own || prepare.disabled) return;
      if (!panel.hidden) {
        panel.replaceChildren();
        panel.hidden = true;
        prepare.setAttribute("aria-expanded", "false");
        return;
      }
      prepare.disabled = true;
      panel.hidden = false;
      panel.replaceChildren(el("p", "Checking private message access…", "muted"));
      try {
        // The server checks the current active employee, not the cached role.
        // No message contents are requested by this access-only call.
        var gate = await fetchJson("?access=1");
        if (!active || token !== own) return;
        if (!gate.ok) {
          var msg = responseError(gate.data, gate.status);
          if (msg) panel.replaceChildren(el("p", msg, "empty"));
          return;
        }
        if (!gate.data || gate.data.allowed !== true) {
          panel.replaceChildren(el("p", "Could not confirm your current message access.", "empty"));
          return;
        }
        var draft = el("textarea");
        draft.rows = 4; draft.maxLength = 1600;
        draft.placeholder = "Write a reply to this business contact (optional).";
        var copy = button("Copy reply draft");
        var hint = el("p", "", "muted");
        hint.setAttribute("role", "status");
        var open = el("a", "Open conversation in Google Voice", "btn btn-primary btn-sm");
        open.href = href; open.target = "_blank"; open.rel = "noopener noreferrer";
        open.referrerPolicy = "no-referrer";
        var log = button("File verified sent reply");
        copy.addEventListener("click", async function () {
          if (!active || token !== own || panel.hidden) return;
          var value = draft.value.trim();
          if (!value) { hint.textContent = "Write your reply draft first."; return; }
          try {
            await navigator.clipboard.writeText(value);
            if (active && token === own && !panel.hidden) hint.textContent = "Draft copied. Paste it in Google Voice and send there.";
          } catch (_) {
            if (!active || token !== own || panel.hidden) return;
            draft.focus(); draft.select();
            hint.textContent = "Copy the selected draft manually, then paste it in Google Voice.";
          }
        });
        log.addEventListener("click", function () {
          if (!active || token !== own || panel.hidden) return;
          // Never infer that a draft was sent. Open the form without text,
          // time or confirmation so staff must check the actual sent message.
          logReply(row);
        });
        panel.replaceChildren(
          el("p", "Draft only · " + row.peerPhone, "muted"),
          el("p", "Sign in to your authorized Google Voice account. Confirm the contact and the DCA office line (470) 485-3123, then send directly in Voice. If the conversation does not open, search that number in Voice. DCA Pro cannot send or confirm delivery.", "hint"),
          field("Reply draft (not sent or saved)", draft), copy, open, log, hint
        );
        prepare.setAttribute("aria-expanded", "true");
      } catch (_) {
        if (active && token === own) panel.replaceChildren(el("p", "Could not confirm access. Close and reopen the reply to retry.", "empty"));
      } finally { prepare.disabled = false; }
    });
  }
  async function load(results, nav, notice, logReply) {
    if (!active) return;
    var own = ++token;
    if (request) request.abort();
    request = new AbortController();
    var params = new URLSearchParams({ page: String(page) });
    if (phone) params.set("phone", phone);
    if (transportFilter) params.set("source", transportFilter);
    if (referralFilter) params.set("referral", referralFilter);
    results.replaceChildren(el("p", "Loading business messages…", "muted"));
    nav.replaceChildren();
    try {
      var result = await fetchJson("?" + params.toString(), { signal: request.signal });
      if (token !== own || !active) return;
      if (!result.ok) {
        var msg = responseError(result.data, result.status);
        if (msg) results.replaceChildren(el("p", msg, "empty"));
        return;
      }
      var rows = result.data.messages || [];
      results.replaceChildren();
      if (!rows.length) results.append(el("p", "No manually filed messages match this view.", "empty"));
      rows.forEach(function (row) {
        var entry = el("article", null, "card");
        entry.append(el("strong", [row.contactLabel, row.peerPhone].filter(Boolean).join(" · ")));
        var labels = { voice_inbound: "Inbound · checked in Google Voice", forwarded_inbound: "Inbound · copied from forwarded notification", voice_outbound: "Outbound · checked in Google Voice" };
        var timestamp = new Date(row.occurredAt).toLocaleString("en-US", {timeZone:"America/New_York"}) + " ET";
        entry.append(el("p", (labels[row.source] || "Manually filed") + " · " + timestamp, "muted"));
        var referral = labelFor(referralOptions,row.referralSource) || "Unknown / not confirmed";
        var evidence = labelFor(evidenceOptions,row.referralEvidence);
        entry.append(el("p", "Referral: " + referral + (evidence ? " · Manually confirmed: " + evidence : ""), "muted"));
        var text = el("p", row.body);
        text.style.whiteSpace = "pre-wrap";
        text.style.overflowWrap = "anywhere";
        entry.append(text);
        addReplyControls(entry, row, own, logReply);
        results.append(entry);
      });
      var prev = button("Previous"), next = button("Next");
      prev.disabled = page <= 1;
      next.disabled = !result.data.hasMore;
      prev.addEventListener("click", function () { page--; load(results, nav, notice, logReply); });
      next.addEventListener("click", function () { page++; load(results, nav, notice, logReply); });
      nav.append(prev, el("span", "Page " + page + " · " + rows.length + " messages shown (not bookings or paid jobs)", "muted"), next);
    } catch (e) {
      if (token === own && active && e.name !== "AbortError") results.replaceChildren(el("p", "Unable to load messages. Refresh to retry.", "empty"));
    }
  }
  function originalTime() {
    // The office is in Atlanta. The control is explicit about its timezone;
    // convert using a supplied offset instead of the browser's local zone.
    var now = new Date();
    var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23" }).formatToParts(now);
    var val = function (type) { return parts.find(function (p) { return p.type === type; }).value; };
    return val("year") + "-" + val("month") + "-" + val("day") + "T" + val("hour") + ":" + val("minute");
  }
  function render(allowed, onUnauthorized) {
    clear();
    if (!allowed) return;
    active = true;
    authLost = onUnauthorized;
    var root = host();
    root.append(el("p", "OFFICE · PRIVATE", "dash-kicker"), el("h1", "Business Messages"));
    root.append(el("p", "Google Voice (470) 485-3123 · Manual log only. Draft a reply here, then open Google Voice and manually send it from your authorized account. This does not sync Google Voice, read Gmail, directly send messages, or verify delivery. Owner and authorized Admin access only.", "muted"));
    var link = el("a", "Open Google Voice", "btn btn-ghost btn-sm");
    link.href = "https://voice.google.com/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    root.append(link);
    var form = el("form", null, "card");
    form.append(el("h2", "File a verified business message"));
    var peer = el("input"); peer.type = "tel"; peer.required = true; peer.maxLength = 40; peer.placeholder = "Other party's number";
    var contact = el("input"); contact.maxLength = 100; contact.placeholder = "Optional name/company";
    var source = pick([["","Choose transport / direction"]].concat(transportOptions)); source.required = true;
    var referral = pick(referralOptions); referral.value = "unknown";
    var evidence = pick([["","Choose evidence"]].concat(evidenceOptions)); evidence.disabled = true;
    var referralConfirm = el("input"); referralConfirm.type = "checkbox"; referralConfirm.disabled = true;
    function updateReferral() {
      var known = referral.value !== "unknown";
      evidence.disabled = !known; evidence.required = known;
      referralConfirm.disabled = !known; referralConfirm.required = known;
      evidence.value = ""; referralConfirm.checked = false;
    }
    referral.addEventListener("change",updateReferral);
    var time = el("input"); time.type = "datetime-local"; time.required = true; time.value = originalTime();
    var offset = el("select"); offset.required = true;
    [["", "Choose correct offset"], ["-05:00", "Eastern Standard Time (EST, UTC−5)"], ["-04:00", "Eastern Daylight Time (EDT, UTC−4)"]].forEach(function (pair) { var opt = el("option", pair[1]); opt.value = pair[0]; offset.append(opt); });
    var body = el("textarea"); body.required = true; body.maxLength = 2000; body.rows = 5; body.placeholder = "Paste the actual business message only—not an entire email.";
    var confirm = el("input"); confirm.type = "checkbox"; confirm.required = true;
    form.append(field("Business contact phone", peer), field("Contact label (optional)", contact), field("Message transport / direction", source), field("Acquisition / referral source", referral), field("How was the referral confirmed?", evidence), field("I verified the selected referral using this evidence (not the shared office number).", referralConfirm), el("p", "Leave referral Unknown unless you have direct evidence. This is a message label, not verified campaign attribution or a booking/payment count.", "hint"), field("Original message date and time (Atlanta)", time), field("Eastern offset at the date", offset), field("Message", body), field("I checked the original business message. It contains no personal messages, verification/security codes or financial credentials.", confirm));
    var save = button("Save to private log", "submit"); save.className = "btn btn-primary";
    var notice = el("p", "", "muted"); notice.setAttribute("role", "status");
    form.append(save, notice); root.append(form);
    function logReply(row) {
      peer.value = row.peerPhone;
      contact.value = row.contactLabel || "";
      source.value = "voice_outbound";
      referral.value = "unknown"; updateReferral();
      time.value = ""; offset.value = "";
      body.value = ""; confirm.checked = false;
      notice.textContent = "Check the actual sent message in Google Voice, paste the text, enter the original time, then confirm and save. Nothing has been recorded or sent.";
      form.scrollIntoView && form.scrollIntoView({block:"start", behavior:"smooth"});
      body.focus && body.focus();
    }
    var filter = el("form", null, "card"), filterPhone = el("input");
    filterPhone.type = "tel"; filterPhone.placeholder = "All business contacts";
    var search = button("Filter", "submit"), reset = button("Clear filter");
    var filterTransport = pick([["","All transports"]].concat(transportOptions));
    var filterReferral = pick([["","All referral sources"]].concat(referralOptions));
    filter.append(field("Filter by phone number", filterPhone),field("Filter by transport",filterTransport),field("Filter by referral",filterReferral), search, reset); root.append(filter);
    var results = el("div"), nav = el("div", null, "row-between"); root.append(results, nav);
    filter.addEventListener("submit", function (e) { e.preventDefault(); phone = filterPhone.value.trim(); transportFilter = filterTransport.value; referralFilter = filterReferral.value; page = 1; load(results, nav, notice, logReply); });
    reset.addEventListener("click", function () { filterPhone.value = ""; phone = ""; filterTransport.value = ""; filterReferral.value = ""; transportFilter = ""; referralFilter = ""; page = 1; load(results, nav, notice, logReply); });
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (!active || save.disabled) return;
      var sessionRoot = root.firstChild;
      save.disabled = true;
      notice.textContent = "Saving…";
      try {
        var r = await fetchJson("", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({
          peerPhone:peer.value, contactLabel:contact.value, source:source.value, referralSource:referral.value, referralEvidence:evidence.value || null, referralConfirmed:referralConfirm.checked,
          occurredAt:time.value + ":00" + offset.value, body:body.value, businessOnly:confirm.checked
        }) });
        if (!active || root.firstChild !== sessionRoot) return;
        if (!r.ok) { var error = responseError(r.data, r.status); if (error) notice.textContent = error; return; }
        notice.textContent = r.data.duplicate ? "This message was already logged; the original referral evidence was kept." : "Saved manually. Nothing was sent.";
        body.value = ""; confirm.checked = false; referral.value = "unknown"; updateReferral(); page = 1; load(results, nav, notice, logReply);
      } catch (_) { if (active && root.firstChild === sessionRoot) notice.textContent = "Save not confirmed. Retry the same entry; duplicates are prevented."; }
      finally { save.disabled = false; }
    });
    load(results, nav, notice, logReply);
  }
  // Never carry message text into another screen/session or cache it locally.
  window.DCAOfficeMessages = {render:render, clear:clear};
})();
