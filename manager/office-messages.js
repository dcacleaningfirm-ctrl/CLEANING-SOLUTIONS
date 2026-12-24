(function () {
  "use strict";
  var token = 0;
  var active = false;
  var authLost = null;
  var page = 1;
  var phone = "";
  var request = null;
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
    phone = "";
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
  async function load(results, nav, notice) {
    if (!active) return;
    var own = ++token;
    if (request) request.abort();
    request = new AbortController();
    var params = new URLSearchParams({ page: String(page) });
    if (phone) params.set("phone", phone);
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
        var text = el("p", row.body);
        text.style.whiteSpace = "pre-wrap";
        text.style.overflowWrap = "anywhere";
        entry.append(text);
        results.append(entry);
      });
      var prev = button("Previous"), next = button("Next");
      prev.disabled = page <= 1;
      next.disabled = !result.data.hasMore;
      prev.addEventListener("click", function () { page--; load(results, nav, notice); });
      next.addEventListener("click", function () { page++; load(results, nav, notice); });
      nav.append(prev, el("span", "Page " + page, "muted"), next);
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
    root.append(el("p", "Google Voice (470) 485-3123 · Manual log only. This does not sync Google Voice, read Gmail, send messages, or verify delivery. Owner and authorized Admin access only.", "muted"));
    var link = el("a", "Open Google Voice", "btn btn-ghost btn-sm");
    link.href = "https://voice.google.com/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    root.append(link);
    var form = el("form", null, "card");
    form.append(el("h2", "File a verified business message"));
    var peer = el("input"); peer.type = "tel"; peer.required = true; peer.maxLength = 40; peer.placeholder = "Other party's number";
    var contact = el("input"); contact.maxLength = 100; contact.placeholder = "Optional name/company";
    var source = el("select"); source.required = true;
    [["", "Choose source"], ["voice_inbound", "Inbound — checked in Google Voice"], ["forwarded_inbound", "Inbound — copied from forwarded message notification"], ["voice_outbound", "Outbound — checked in Google Voice"]].forEach(function (pair) { var opt = el("option", pair[1]); opt.value = pair[0]; source.append(opt); });
    var time = el("input"); time.type = "datetime-local"; time.required = true; time.value = originalTime();
    var offset = el("select"); offset.required = true;
    [["", "Choose correct offset"], ["-05:00", "Eastern Standard Time (EST, UTC−5)"], ["-04:00", "Eastern Daylight Time (EDT, UTC−4)"]].forEach(function (pair) { var opt = el("option", pair[1]); opt.value = pair[0]; offset.append(opt); });
    var body = el("textarea"); body.required = true; body.maxLength = 2000; body.rows = 5; body.placeholder = "Paste the actual business message only—not an entire email.";
    var confirm = el("input"); confirm.type = "checkbox"; confirm.required = true;
    form.append(field("Business contact phone", peer), field("Contact label (optional)", contact), field("Source / direction", source), field("Original message date and time (Atlanta)", time), field("Eastern offset at the date", offset), field("Message", body), field("I checked the original business message. It contains no personal messages, verification/security codes or financial credentials.", confirm));
    var save = button("Save to private log", "submit"); save.className = "btn btn-primary";
    var notice = el("p", "", "muted"); notice.setAttribute("role", "status");
    form.append(save, notice); root.append(form);
    var filter = el("form", null, "card"), filterPhone = el("input");
    filterPhone.type = "tel"; filterPhone.placeholder = "All business contacts";
    var search = button("Filter", "submit"), reset = button("Clear filter");
    filter.append(field("Filter by phone number", filterPhone), search, reset); root.append(filter);
    var results = el("div"), nav = el("div", null, "row-between"); root.append(results, nav);
    filter.addEventListener("submit", function (e) { e.preventDefault(); phone = filterPhone.value.trim(); page = 1; load(results, nav, notice); });
    reset.addEventListener("click", function () { filterPhone.value = ""; phone = ""; page = 1; load(results, nav, notice); });
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (!active || save.disabled) return;
      var sessionRoot = root.firstChild;
      save.disabled = true;
      notice.textContent = "Saving…";
      try {
        var r = await fetchJson("", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({
          peerPhone:peer.value, contactLabel:contact.value, source:source.value,
          occurredAt:time.value + ":00" + offset.value, body:body.value, businessOnly:confirm.checked
        }) });
        if (!active || root.firstChild !== sessionRoot) return;
        if (!r.ok) { var error = responseError(r.data, r.status); if (error) notice.textContent = error; return; }
        notice.textContent = r.data.duplicate ? "This message was already logged." : "Saved manually. Nothing was sent.";
        body.value = ""; confirm.checked = false; page = 1; load(results, nav, notice);
      } catch (_) { if (active && root.firstChild === sessionRoot) notice.textContent = "Save not confirmed. Retry the same entry; duplicates are prevented."; }
      finally { save.disabled = false; }
    });
    load(results, nav, notice);
  }
  // Never carry message text into another screen/session or cache it locally.
  window.DCAOfficeMessages = {render:render, clear:clear};
})();
