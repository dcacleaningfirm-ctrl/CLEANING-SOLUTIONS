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
  var button = document.getElementById("owner-phone-alerts");
  if (!button) return;
  var api = "/api/owner-phone-alerts";
  button.addEventListener("click", async function () {
    if (!("PushManager" in window) || !("Notification" in window)) {
      alert("Open the installed DCA Pro Manager app from your phone’s Home Screen to enable push alerts.");
      return;
    }
    button.disabled = true;
    try {
      var permission = await Notification.requestPermission();
      if (permission !== "granted") throw Error("Allow notifications for DCA Pro Manager in your phone settings.");
      var registration = await Promise.race([navigator.serviceWorker.ready, new Promise(function (_, reject) {
        setTimeout(function () { reject(Error("Reopen DCA Pro while online and try again.")); }, 12000);
      })]);
      var subscription = await registration.pushManager.getSubscription();
      var action = "enable";
      if (subscription && !confirm("Send a test alert to this phone? Select Cancel for the option to turn alerts off.")) {
        if (!confirm("Turn off DCA Pro alerts on this device?")) return;
        action = "disable";
      }
      if (!subscription) {
        var response = await fetch(api);
        if (!response.ok) throw Error("Please sign in to your DCA Pro team account and try again.");
        var config = await response.json();
        var raw = atob(config.publicKey.replace(/-/g, "+").replace(/_/g, "/"));
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, function (c) { return c.charCodeAt(0); })
        });
      }
      var result = await fetch(api, { method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({action:action, device:subscription.toJSON()}) });
      if (!result.ok) {
        var problem = await result.json();
        if (problem.reconnect && subscription) await subscription.unsubscribe().catch(function () {});
        throw Error(problem.error || "Could not update alerts.");
      }
      if (action === "disable") await subscription.unsubscribe();
      alert(action === "disable" ? "Alerts turned off on this device." : "Test sent. Check your phone notifications for DCA Pro Manager.");
    } catch (error) { alert(error.message || "Could not enable phone alerts."); }
    finally { button.disabled = false; }
  });
})();
