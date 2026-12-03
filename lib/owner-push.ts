import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import webpush from "web-push";

export interface Device {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const store = () => getStore({ name: "manager-owner-push", consistency: "strong" });
const keyFor = (endpoint: string) => "devices/" + createHash("sha256").update(endpoint).digest("hex");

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

export async function saveDevice(device: Device) {
  await store().setJSON(keyFor(device.endpoint), device);
}
export async function removeDevice(endpoint: string) { await store().delete(keyFor(endpoint)); }

export async function alertOwnerPhone(body: string, view: string) {
  try {
    const blobs = store();
    const { blobs: devices } = await blobs.list({ prefix: "devices/" });
    await Promise.all(devices.map(async ({ key }) => {
      const device: Device | null = await blobs.get(key, { type: "json" });
      if (!device) return;
      try { await sendToDevice(device, body, view); }
      catch (error) {
        const status = (error as {statusCode?:number}).statusCode;
        if (status === 410 || status === 404) await blobs.delete(key);
        else console.warn("Owner phone alert failed", { status });
      }
    }));
  } catch { console.warn("Owner phone alerts unavailable"); }
}
