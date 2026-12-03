import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { assignmentRecipients, shouldNotifyDevice } from "./route-notification-recipients.ts";
import webpush from "web-push";

export interface Device {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const store = () => getStore({ name: "manager-owner-push", consistency: "strong" });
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
    timeout: 5000, TTL: 600
  });
}

export async function saveDevice(device: Device, employeeId: number) {
  const key = keyFor(device.endpoint);
  await store().delete("devices/" + key);
  await store().setJSON("team/" + key, { endpoint: device.endpoint, keys: device.keys, employeeId });
}
export async function removeDevice(endpoint: string) { await Promise.all(["devices/", "team/"].map(prefix => store().delete(prefix + keyFor(endpoint)))); }

async function notifyPhones(body: string, view: string, assignedTo?: number, includeOffice = false) {
  try {
    const blobs = store();
    const lists = await Promise.all(["devices/", "team/"].map(prefix => blobs.list({ prefix })));
    const devices = lists.flatMap(list => list.blobs);
    if (!devices.length) return;
    const [{ db }, { employees }, { eq }, { isOwner }] = await Promise.all([
      import("../db/index.js"), import("../db/schema.js"), import("drizzle-orm"), import("./manager-session.js")
    ]);
    const staff = await db.select({ id: employees.id, role: employees.role, email: employees.email, name: employees.name })
      .from(employees).where(eq(employees.active, true));
    const owners = staff.filter(person => isOwner(person.role));
    const recipients = assignedTo === undefined ? new Set(owners.map(person => person.id)) : assignmentRecipients(staff, assignedTo);
    if (includeOffice) for (const id of assignmentRecipients(staff)) recipients.add(id);
    // Subscriptions created before team alerts belonged exclusively to the owner.
    const legacyOwner = assignedTo === undefined ? owners.length > 0 : owners.length === 1 && recipients.has(owners[0].id);
    await Promise.all(devices.map(async ({ key }) => {
      const device: (Device & {employeeId?: number}) | null = await blobs.get(key, { type: "json" });
      if (!device || !shouldNotifyDevice(device.employeeId, recipients, legacyOwner)) return;
      try { await sendToDevice(device, body, view); }
      catch (error) {
        const status = (error as {statusCode?:number}).statusCode;
        if (status === 410 || status === 404) await blobs.delete(key);
        else console.warn("Owner phone alert failed", { status });
      }
    }));
  } catch { console.warn("Owner phone alerts unavailable"); }
}

export function alertOwnerPhone(body: string, view: string) {
  return notifyPhones(body, view);
}

export async function alertJobAssignment(assignedTo: number | null | undefined, jobId: number) {
  if (assignedTo) await notifyPhones("Job #" + jobId + " has been assigned. Open Jobs to see the route.", "jobs", assignedTo);
}

export function alertOfficePhone(body: string, view: string) {
  return notifyPhones(body, view, undefined, true);
}
