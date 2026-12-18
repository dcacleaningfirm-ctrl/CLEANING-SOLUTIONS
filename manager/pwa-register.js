(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;

  window.addEventListener("load", function () {
    navigator.serviceWorker.register("/manager/sw.js", { scope: "/manager/" })
      .then(function (registration) {
        registration.update().catch(function () {});
      })
      .catch(function (error) {
        console.warn("DCA Pro service worker registration failed", error);
      });
  });
})();

(function () {
  "use strict";
  var button = document.getElementById("owner-phone-alerts");
  if (!button) return;
  var api = "/api/owner-phone-alerts";
  var busy = false;
  var statusSequence = 0;

  function supported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }

  async function deviceRequest(action, subscription) {
    var response = await fetch(api, {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: action, device: subscription.toJSON() })
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      var error = Error(data.error || "Could not update phone alerts. Please try again.");
      error.reconnect = Boolean(data.reconnect);
      throw error;
    }
    return data;
  }

  function label(text) { button.textContent = "Phone alerts: " + text; }

  // A local subscription alone is not proof that the current account and the
  // server have registered this phone. Check on sign-in and on returning to
  // the app, without requesting permission or sending a test in the background.
  async function refreshStatus() {
    if (button.hidden || busy) return;
    var sequence = ++statusSequence;
    var result;
    try {
      if (!supported()) result = "install app";
      else if (Notification.permission === "denied") result = "blocked";
      else if (Notification.permission !== "granted") result = "off";
      else {
        var registration = await navigator.serviceWorker.getRegistration("/manager/");
        var subscription = registration && await registration.pushManager.getSubscription();
        result = subscription && (await deviceRequest("status", subscription)).registered
          ? "connected" : "reconnect";
      }
    } catch (error) { result = "check connection"; }
    if (sequence === statusSequence && !busy && !button.hidden) label(result);
  }

  button.addEventListener("click", async function () {
    if (!supported()) {
      alert("Open the installed DCA Pro Manager app from your phone’s Home Screen to enable push alerts.");
      return;
    }
    busy = true;
    ++statusSequence;
    button.disabled = true;
    try {
      var permission = await Notification.requestPermission();
      if (permission !== "granted") throw Error("Allow notifications for DCA Pro Manager in your phone settings.");
      var registration = await Promise.race([navigator.serviceWorker.ready, new Promise(function (_, reject) {
        setTimeout(function () { reject(Error("Reopen DCA Pro while online and try again.")); }, 12000);
      })]);
      var subscription = await registration.pushManager.getSubscription();
      var action = "enable";
      // An orphaned or previous-account subscription must be registered again
      // rather than showing a misleading option to turn off working alerts.
      if (subscription && (await deviceRequest("status", subscription)).registered &&
          !confirm("Send a test alert to this phone? Select Cancel for the option to turn alerts off.")) {
        if (!confirm("Turn off DCA Pro alerts on this device?")) return;
        action = "disable";
      }
      if (!subscription) {
        var response = await fetch(api, { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw Error("Please sign in to your DCA Pro team account and try again.");
        var config = await response.json();
        if (typeof config.publicKey !== "string" || !config.publicKey) throw Error("Phone alert configuration is unavailable. Try again later.");
        var encoded = config.publicKey.replace(/-/g, "+").replace(/_/g, "/");
        var raw = atob(encoded + "=".repeat((4 - encoded.length % 4) % 4));
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, function (c) { return c.charCodeAt(0); })
        });
      }
      try { await deviceRequest(action, subscription); }
      catch (error) {
        if (error.reconnect) {
          await subscription.unsubscribe().catch(function () {});
          throw Error("This phone subscription expired. Tap Phone alerts again to reconnect.");
        }
        throw error;
      }
      if (action === "disable") await subscription.unsubscribe();
      alert(action === "disable" ? "Alerts turned off on this device." : "Test accepted by the push service. Check your phone notifications to confirm it arrived.");
    } catch (error) { alert(error.message || "Could not enable phone alerts."); }
    finally {
      busy = false;
      button.disabled = false;
      refreshStatus();
    }
  });

  if (window.MutationObserver) {
    new MutationObserver(refreshStatus).observe(button, { attributes: true, attributeFilter: ["hidden"] });
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") refreshStatus();
  });
  window.addEventListener("load", refreshStatus);
  refreshStatus();
})();
