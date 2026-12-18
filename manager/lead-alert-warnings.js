(function () {
  "use strict";

  var timer = null;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function removeWarnings() {
    document.querySelectorAll("[data-lead-alert-warning]").forEach(function (node) { node.remove(); });
  }

  function resolveAlert(id, button) {
    if (!id) return;
    if (button) {
      button.disabled = true;
      button.textContent = "Resolving…";
    }
    fetch("/api/lead-alert-failures", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notificationId: id })
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) throw new Error(data.error || "Could not resolve alert");
          return data;
        });
      })
      .then(function () { check(); })
      .catch(function (error) {
        if (button) {
          button.disabled = false;
          button.textContent = "Mark resolved";
        }
        if (window.console && console.error) console.error("lead alert resolve failed", error);
      });
  }

  function render(data) {
    removeWarnings();
    if (!data || !data.count) return;

    ["dashboard", "leads"].forEach(function (viewName) {
      var host = document.getElementById("view-" + viewName);
      if (host && viewName === "dashboard") host = host.querySelector("[data-dashboard-warnings]");
      if (!host) return;
      var first = data.failures[0] || {};
      var phoneFailure = first.kind === "phone_push" || first.kind === "phone_push_test";
      var leadText = first.leadId ? " Lead #" + first.leadId + " needs a manual call." : " A lead needs a manual call.";
      var guidance = phoneFailure
        ? " Reopen DCA Pro on the affected phone and tap Phone alerts to reconnect or send a test."
        : leadText;
      var box = document.createElement("div");
      box.setAttribute("data-lead-alert-warning", "1");
      box.style.border = "1px solid #ef4444";
      box.style.borderRadius = "12px";
      box.style.padding = "12px 14px";
      box.style.marginBottom = "14px";
      box.style.background = "rgba(239,68,68,.10)";
      box.innerHTML =
         '<strong style="color:#f87171">' + (phoneFailure ? "Phone alert failed — CHECK DEVICE" : "Office alert failed — CALL NEEDED") + '</strong>' +
        '<div style="margin-top:4px">' + data.count + ' unresolved alert failure' + (data.count === 1 ? "" : "s") + '.' + esc(guidance) + '</div>' +
        (first.error ? '<div class="muted" style="margin-top:4px">Latest error: ' + esc(first.error) + '</div>' : "") +
        '<div style="margin-top:10px"><button type="button" class="btn btn-ghost btn-sm" data-resolve-lead-alert="' + esc(first.id) + '">Mark resolved</button></div>';
      host.insertBefore(box, host.firstChild);
    });
  }

  function check() {
    var app = document.getElementById("app");
    if (!app || app.hidden) return;
    fetch("/api/lead-alert-failures", { credentials: "same-origin", cache: "no-store" })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) return null;
        return res.json().then(function (data) {
          if (!res.ok) throw new Error(data.error || "Lead alert check failed");
          return data;
        });
      })
      .then(function (data) { if (data) render(data); })
      .catch(function () {});
  }

  document.addEventListener("dca:dashboard-ready", check);
  document.addEventListener("click", function (event) {
    var resolve = event.target.closest && event.target.closest("[data-resolve-lead-alert]");
    if (resolve) {
      event.preventDefault();
      resolveAlert(Number(resolve.getAttribute("data-resolve-lead-alert")), resolve);
      return;
    }
    if (event.target.closest && event.target.closest("#tabs .tab")) setTimeout(check, 100);
  });

  var app = document.getElementById("app");
  if (app && window.MutationObserver) {
    new MutationObserver(function () {
      if (app.hidden) removeWarnings();
      else check();
    }).observe(app, { attributes: true, attributeFilter: ["hidden"] });
  }

  setTimeout(check, 400);
  timer = setInterval(check, 60000);
  window.addEventListener("beforeunload", function () { if (timer) clearInterval(timer); });
})();
