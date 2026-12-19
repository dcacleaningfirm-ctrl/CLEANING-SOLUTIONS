import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { assignmentRecipients, shouldNotifyDevice } from "./route-notification-recipients.ts";
import webpush from "web-push";
import { trackPhonePushAttempt } from "./phone-push-failure.ts";

export interface Device {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const store = () => getStore({ name: "manager-owner-push", consistency: "strong" });
const MISSING_OWNER_DEVICE = "No phone registered for the owner. Open DCA Pro on the owner’s phone and turn on alerts.";
const keyFor = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

export function validDevice(device: Device): boolean {
  try {
    const u = new URL(device.endpoint);
    const supported = ["web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com"].includes(u.hostname)
      || u.hostname.endsWith(".push.apple.com") || u.hostname.endsWith(".notify.windows.com");
    return supported && u.protocol === "https:" && !u.port && !u.username && !u.password
      && !u.search && !u.hash && u.pathname.length > 1 && device.endpoint.length < 4096
      && /^[A-Za-z0-9_-]{87}$/.test(device.keys.p256dh) && /^[A-Za-z0-9_-]{22}$/.test(device.keys.auth);
  } catch { return false; }
}

async function signingKeys() {
  const blobs = store();
  const read = () => blobs.get("vapid", { type: "json" }) as Promise<{publicKey:string; privateKey:string} | null>;
  const existing = await read();
  if (existing) return existing;
  await blobs.setJSON("vapid", webpush.generateVAPIDKeys(), { onlyIfNew: true });
  const saved = await read();
  if (!saved) throw new Error("Push configuration unavailable");
  return saved;
}

export async function publicPushKey() { return (await signingKeys()).publicKey; }

export async function sendToDevice(device: Device, body: string, view: string) {
  const keys = await signingKeys();
  await webpush.sendNotification(device, JSON.stringify({ body, view }), {
    vapidDetails: { subject: "mailto:info@dcacleaningsolutions.com", ...keys },
    timeout: 5000, TTL: 600, urgency: "high"
  });
}

export async function saveDevice(device: Device, employeeId: number) {
  const key = keyFor(device.endpoint);
  await store().setJSON("team/" + key, { endpoint: device.endpoint, keys: device.keys, employeeId });
  await store().delete("devices/" + key);
  // A successful reconnect closes only the missing-device warning for this
  // account, not unrelated delivery failures.
  try {
    const [{ db }, { notifications }, { and, eq }] = await Promise.all([
      import("../db/index.js"), import("../db/schema.js"), import("drizzle-orm")
    ]);
    await db.update(notifications).set({ status: "resolved", error: null }).where(and(
      eq(notifications.kind, "phone_push"), eq(notifications.status, "failed"),
      eq(notifications.recipient, "Team member #" + employeeId), eq(notifications.error, MISSING_OWNER_DEVICE)
    ));
  } catch { console.warn("Could not resolve missing phone registration warning"); }
}
// A browser subscription can survive a sign-out, failed registration, or site
// migration. Only treat it as connected when it belongs to this signed-in user.
export async function isDeviceRegistered(subscription: Device, employeeId: number) {
  const device = await store().get("team/" + keyFor(subscription.endpoint), { type: "json" }) as (Device & { employeeId?: number }) | null;
  return Boolean(device && validDevice(device) && device.employeeId === employeeId
    && device.keys.p256dh === subscription.keys.p256dh && device.keys.auth === subscription.keys.auth);
}
export async function removeDevice(endpoint: string) { await Promise.all(["devices/", "team/"].map(prefix => store().delete(prefix + keyFor(endpoint)))); }

export async function sendTrackedPhonePush(
  device: Device, body: string, view: string,
  meta: { employeeId?: number; jobId?: number; test?: boolean } = {},
) {
  const failure = await trackPhonePushAttempt(
    () => sendToDevice(device, body, view),
    async ({ reason }) => {
      const [{ db }, { notifications }] = await Promise.all([
        import("../db/index.js"), import("../db/schema.js"),
      ]);
      // Store only the action and an internal recipient label. Never store push tokens or payloads.
      await db.insert(notifications).values({
        jobId: meta.jobId,
        kind: meta.test ? "phone_push_test" : "phone_push",
        channel: "push",
        recipient: meta.employeeId === undefined ? "Owner phone" : "Team member #" + meta.employeeId,
        body: meta.test ? "Phone test alert failed" : "Phone alert failed",
        status: "failed",
        provider: "web-push",
        error: reason,
      });
    },
    () => console.warn("Could not record phone alert failure"),
  );
  // A provider acceptance is not proof the phone displayed the alert. Keep a
  // per-recipient receipt without recording the subscription or customer data.
  if (!failure) {
    const recipient = meta.employeeId === undefined ? "Owner phone" : "Team member #" + meta.employeeId;
    console.log("Phone push accepted", { recipient, view, test: Boolean(meta.test) });
    try {
      const [{db},{notifications}] = await Promise.all([import("../db/index.js"),import("../db/schema.js")]);
      await db.insert(notifications).values({jobId:meta.jobId,kind:"phone_push_delivery",channel:"push",recipient,body:"Push provider accepted " + view + " alert",status:"sent",provider:"web-push"});
    } catch { console.warn("Could not record push acceptance", {recipient,view}); }
  } else console.warn("Phone push failed", {recipient:meta.employeeId === undefined ? "Owner phone" : "Team member #" + meta.employeeId,view,status:failure.status});
  return failure;
}

async function recordMissingOwnerPhone(employeeId: number) {
  const [{ db }, { notifications }, { and, eq }] = await Promise.all([
    import("../db/index.js"), import("../db/schema.js"), import("drizzle-orm")
  ]);
  const recipient = "Team member #" + employeeId;
  const [existing] = await db.select({ id: notifications.id }).from(notifications).where(and(
    eq(notifications.kind, "phone_push"), eq(notifications.status, "failed"),
    eq(notifications.recipient, recipient), eq(notifications.error, MISSING_OWNER_DEVICE)
  )).limit(1);
  if (!existing) await db.insert(notifications).values({
    kind: "phone_push", channel: "push", recipient, body: "Phone alert unavailable",
    status: "failed", provider: "web-push", error: MISSING_OWNER_DEVICE,
  });
}

async function notifyPhones(body: string, view: string, assignedTo?: number, includeOffice = false, jobId?: number) {
  try {
    const blobs = store();
    const lists = await Promise.all(["devices/", "team/"].map(prefix => blobs.list({ prefix })));
    const devices = lists.flatMap(list => list.blobs);
    const [{ db }, { employees }, { eq }, { isOwner }] = await Promise.all([
      import("../db/index.js"), import("../db/schema.js"), import("drizzle-orm"), import("./manager-session.js")
    ]);
    const staff = await db.select({ id: employees.id, role: employees.role, email: employees.email, name: employees.name })
      .from(employees).where(eq(employees.active, true));
    const owners = staff.filter(person => isOwner(person.role));
    const recipients = new Set(owners.map(person => person.id));
    if (assignedTo !== undefined) for (const id of assignmentRecipients(staff, assignedTo)) recipients.add(id);
    if (includeOffice) for (const id of assignmentRecipients(staff)) recipients.add(id);
    // Subscriptions created before team alerts belonged exclusively to the owner.
    const legacyOwner = owners.length > 0;
    const missingOwners = new Set(owners.filter(person => recipients.has(person.id)).map(person => person.id));
    const registeredEndpoints = new Set<string>();
    // Prefer the account-bound subscription if a legacy copy still exists.
    devices.sort((a,b) => Number(b.key.startsWith("team/")) - Number(a.key.startsWith("team/")));
    const subscriptions = await Promise.all(devices.map(async ({key}) => ({
      key, device: await blobs.get(key, { type: "json" }) as (Device & {employeeId?: number}) | null
    })));
    await Promise.all(subscriptions.map(async ({ device }) => {
      if (!device || !validDevice(device) || registeredEndpoints.has(device.endpoint)) return;
      // Keep ownership of a known device even if it is not in this event’s
      // recipient list; never send a legacy copy to a different account.
      registeredEndpoints.add(device.endpoint);
      if (!shouldNotifyDevice(device.employeeId, recipients, legacyOwner)) return;
      if (device.employeeId !== undefined) missingOwners.delete(device.employeeId);
      else if (owners.length === 1) missingOwners.delete(owners[0].id);
      const failure = await sendTrackedPhonePush(device, body, view, { employeeId: device.employeeId, jobId });
      if (failure?.expired) await removeDevice(device.endpoint);
      else if (failure) console.warn("Owner phone alert failed", { status: failure.status });
    }));
    await Promise.all([...missingOwners].map(employeeId => recordMissingOwnerPhone(employeeId)
      .catch(() => console.warn("Could not record missing phone registration"))));
  } catch { console.warn("Owner phone alerts unavailable"); }
}

export function alertOwnerPhone(body: string, view: string) {
  return notifyPhones(body, view);
}

export async function alertJobAssignment(assignedTo: number | null | undefined, jobId: number) {
  const message = "Job #" + jobId + (assignedTo ? " has been assigned. Open Jobs to see the route." : " is unassigned. Open Jobs to review it.");
  await notifyPhones(message, "jobs", assignedTo ?? undefined, true, jobId);
}

/** Schedule a non-critical owner alert after a committed activity. */
export function queueOwnerActivity(context: {waitUntil?: (task: Promise<void>) => void}, body: string, view: string) {
  try {
    if (typeof context.waitUntil !== "function") { console.warn("Owner activity notification could not be scheduled", {view}); return; }
    context.waitUntil(Promise.resolve().then(() => alertOwnerPhone(body, view)).catch(() => console.warn("Owner activity notification failed", {view})));
  } catch { console.warn("Owner activity notification could not be scheduled", {view}); }
}

export function alertOfficePhone(body: string, view: string) {
  return notifyPhones(body, view, undefined, true);
}

/** Manager-entered payments only. This cannot delay or fail the payment response. */
export function queueOfficeRecordedPaymentAlert(
  context: { waitUntil?: (task: Promise<void>) => void },
  jobId: number,
  cloverChargeId?: string | null
) {
  try {
    if (typeof context.waitUntil !== "function") {
      console.warn("Could not schedule the office payment phone alert", { jobId });
      return;
    }
    context.waitUntil(Promise.resolve().then(async () => {
      if (cloverChargeId) {
        // A Clover retry must not produce two notifications, even if two
        // successful requests overlap before the database's duplicate lookup.
        const claim = await store().setJSON(
          "manager-payment-alerts/" + keyFor(cloverChargeId), true, { onlyIfNew: true }
        );
        if (!claim.modified) return;
      }
      await notifyPhones("A payment was recorded. Open DCA Pro for details.", "dashboard", undefined, true, jobId);
    }).catch(() => console.warn("Could not send the office payment phone alert", { jobId })));
  } catch {
    console.warn("Could not schedule the office payment phone alert", { jobId });
  }
}
