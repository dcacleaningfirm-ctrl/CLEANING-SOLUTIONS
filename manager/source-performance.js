(function () {
  "use strict";

  var cache = null;
  var loading = false;
  var loadedAt = 0;
  var sessionGeneration = 0;
  var money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtMoney(cents) {
    return money.format((Number(cents) || 0) / 100);
  }

  function pct(bookings, leads) {
    return leads ? Math.round((Number(bookings || 0) / Number(leads)) * 100) + "%" : "—";
  }

  function table(title, rows) {
    return (
      '<div class="card">' +
      '<div class="row-between"><div><p class="eyebrow">Revenue attribution</p><h2>' + esc(title) + '</h2></div></div>' +
      (rows && rows.length
        ? '<table><thead><tr><th>' + (title === "Revenue by source" ? "Source" : "Campaign") +
          '</th><th class="right">Requests</th><th class="right">Booked</th><th class="right">Conv.</th><th class="right">Recorded net</th></tr></thead><tbody>' +
          rows.map(function (row) {
            return '<tr><td><strong>' + esc(row.key || "unknown") + '</strong></td>' +
              '<td class="right mono">' + Number(row.leads || 0) + '</td>' +
              '<td class="right mono">' + Number(row.bookings || 0) + '</td>' +
              '<td class="right mono">' + pct(row.bookings, row.leads) + '</td>' +
              '<td class="right mono"><strong>' + esc(fmtMoney(row.revenueCents || 0)) + '</strong></td></tr>';
          }).join("") +
          '</tbody></table>'
        : '<p class="empty">No attributed activity in this period yet.</p>') +
      '</div>'
    );
  }

  function funnelTable(evidence) {
    var intro = '<div class="card"><p class="eyebrow">This week · Atlanta time</p><h2>Paid traffic and phone evidence</h2>';
    if (!evidence || evidence.available !== true) {
      return intro + '<p>Measurement unavailable. Do not interpret this as zero traffic or calls.</p></div>';
    }
    var rows = evidence.weekly || [];
    return intro +
      '<p class="hint">Tagged paid arrivals and phone-button intent are best-effort website evidence, deduplicated by hashed ad ID or browser session. They are not unique people, billed clicks, leads or calls. Verified incoming calls are signed Twilio arrivals, not necessarily answered or ad-attributed; Google Voice direct calls are separate below. No historical backfill, and reporting starts only after rollout. These counts are not a matched customer funnel; compare the separate job ledger above.</p>' +
      (rows.length ? '<table><thead><tr><th>Evidence source</th><th>Tagged paid arrivals</th><th>Phone tap intent</th><th>Verified incoming calls</th></tr></thead><tbody>' +
        rows.map(function (row) {
          return '<tr><td>' + esc(row.source || "Unknown") + '</td><td>' + Number(row.paidArrivals || 0) + '</td><td>' +
            Number(row.phoneTaps || 0) + '</td><td>' + Number(row.incomingCalls || 0) + '</td></tr>';
        }).join("") + '</tbody></table>' :
        '<p class="empty">No measurement evidence captured this week yet. This does not establish that no ads or calls occurred.</p>') +
      '</div>';
  }

  function voiceTable(rows) {
    return '<div class="card"><p class="eyebrow">This week · Atlanta time</p><h2>Office-checked Google Voice inquiries</h2>' +
      '<p class="hint">Manually verified service inquiries, not automatic sync or ad-platform call conversions. Source is only credited when supported by caller statement, a matching campaign record, referral evidence or a verified vendor request/work order. Unknown stays unknown. Booked and paid outcomes are counted by the linked job ledger above; does not represent all calls or missed calls.</p>' +
      (Array.isArray(rows) && rows.length ? '<table><thead><tr><th>Acquisition source</th><th>Logged inquiries</th></tr></thead><tbody>' +
        rows.map(function(row){return '<tr><td>' + esc(row.source || "Unknown") + '</td><td>' + Number(row.calls || 0) + '</td></tr>';}).join("") + '</tbody></table>' :
        '<p class="empty">No office-checked inquiries reported yet; this does not prove no calls occurred.</p>') + '</div>';
  }

  function paint(data) {
    var host = document.querySelector("[data-dashboard-reports]");
    if (!host || document.getElementById("source-performance-panel")) return;

    var panel = document.createElement("div");
    panel.id = "source-performance-panel";
    var weekly = data.weekly || [];
    var paid = weekly.reduce(function (sum, row) { return sum + Number(row.completedPaid); }, 0);
    var confirmed = weekly.reduce(function(sum,row){return sum+Number(row.confirmedCapturePaid || 0);},0);
    panel.innerHTML =
      '<div class="card"><h2>This week: ' + paid + ' of 17 completed this week & recorded paid jobs</h2>' +
      '<p>Week starts Monday, Atlanta time. Booking requests include reviewed genuine signed calls linked to existing jobs only when no separate inquiry exists. Recorded totals are provisional; refunds reduce balances, conflicting receipt identities are excluded. Strictly confirmed capture subset: ' + confirmed + '. Legacy/manual payment verification, call coverage, ad spend and cost per acquisition are incomplete.</p>' +
      '<table><thead><tr><th>Source</th><th>Booking requests</th><th>Booked</th><th>Deposit covered (recorded)</th><th>Completed paid (recorded)</th><th>Confirmed capture subset</th></tr></thead><tbody>' +
      weekly.map(function (row) { return '<tr><td>' + esc(row.key) + '</td><td>' + Number(row.requests) +
        '</td><td>' + Number(row.bookings || 0) + '</td><td>' + Number(row.deposits) + '</td><td>' + Number(row.completedPaid) + '</td><td>' + Number(row.confirmedCapturePaid || 0) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      funnelTable(data.funnelEvidence) +
      voiceTable(data.googleVoiceCalls) +
      '<div class="card"><p class="eyebrow">What is making money</p><h2>Lead source performance</h2>' +
      '<p class="hint">Last ' + Number(data.periodDays || 90) +
      ' days. Recorded net receipts include refunds, not necessarily independently confirmed provider captures. Ad spend and cost per booking are unavailable; missing source data is not zero performance.</p></div>' +
      table("Revenue by source", data.sources || []) +
      table("Revenue by campaign", data.campaigns || []);
    host.appendChild(panel);
  }

  function load() {
    var host = document.querySelector("[data-dashboard-reports]");
    if (!host || document.getElementById("source-performance-panel")) return;
    if (cache && Date.now() - loadedAt < 60000) {
      paint(cache);
      return;
    }
    if (loading) return;
    loading = true;
    var generation = sessionGeneration;
    fetch("/api/source-performance", { credentials: "same-origin" })
      .then(function (response) {
        if (response.status === 401 || response.status === 403) return null;
        return response.json().then(function (data) {
          if (!response.ok) throw new Error(data.error || "Source performance unavailable");
          return data;
        });
      })
      .then(function (data) {
        if (!data || generation !== sessionGeneration || (app && app.hidden) || !host.isConnected) return;
        cache = data;
        loadedAt = Date.now();
        paint(data);
      })
      .catch(function (error) {
        if (window.console && window.console.error) window.console.error("source performance", error);
        if (generation === sessionGeneration && host.isConnected && (!app || !app.hidden) && !document.getElementById("source-performance-panel")) { var errorPanel=document.createElement("div"); errorPanel.id="source-performance-panel"; errorPanel.className="card"; errorPanel.textContent="Source performance unavailable. Try refreshing; do not interpret as zero jobs."; host.appendChild(errorPanel); }
      })
      .finally(function () { if (generation === sessionGeneration) loading = false; });
  }

  var dashboard = document.getElementById("view-dashboard");
  if (dashboard && typeof MutationObserver === "function") {
    new MutationObserver(function () { setTimeout(load, 0); }).observe(dashboard, { childList: true });
  }
  document.addEventListener("dca:dashboard-ready", load);
  document.addEventListener("click", function (event) {
    var tab = event.target && event.target.closest ? event.target.closest('[data-view="dashboard"]') : null;
    if (tab) setTimeout(load, 25);
  });
  var app = document.getElementById("app");
  if (app && typeof MutationObserver === "function") {
    new MutationObserver(function () { if (app.hidden) { cache = null; loadedAt = 0; sessionGeneration++; loading = false; } })
      .observe(app, { attributes: true, attributeFilter: ["hidden"] });
  }
  setTimeout(load, 250);
})();
