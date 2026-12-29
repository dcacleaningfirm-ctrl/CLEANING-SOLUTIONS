import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";

export const FUNNEL_SOURCES = [
  "Google Ads — BBB tagged",
  "Google Ads — other or unspecified",
  "Meta Ads — paid tagged",
  "Other paid tagged",
  "Google organic tagged",
  "Meta referral tagged (paid unconfirmed)",
  "CityLocal referral",
  "Square turnover referral",
  "ChatGPT referral",
  "Other or untagged website"
] as const;
export type PublicFunnelSource = typeof FUNNEL_SOURCES[number];
export const VERIFIED_PHONE_SOURCE = "Twilio incoming — acquisition unknown";
const PAID_SOURCES = new Set<string>(FUNNEL_SOURCES.slice(0, 4));
const PUBLIC_SOURCES = new Set<string>(FUNNEL_SOURCES);
export const CANONICAL_ORIGIN = "https://www.dcacleaningsolutions.com";
export function isPrimaryFunnelSite(context?: { site?: { id?: string } }) {
  // A known production site only: fail closed for unknown/duplicate sites.
  return context?.site?.id === "6905ad23-aaa9-4710-af39-cac89636bb92";
}

type EventEvidence = { id: string; kind: "paid_arrival" | "phone_tap" | "verified_incoming_call"; source: string };

function eventKey(kind: string, key: string): string {
  // Domain separation prevents the same dedupe ID from equating phone intent
  // to an arrival or a provider call. This key is never returned to clients.
  return createHash("sha256").update("dca-source-funnel:v1:" + kind + ":" + key).digest("hex");
}

export function publicEvent(body: unknown): EventEvidence | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const event = body as Record<string, unknown>;
  if (Object.keys(event).sort().join(",") !== "key,kind,source") return null;
  const { kind, key, source } = event;
  if (kind !== "paid_arrival" && kind !== "phone_tap") return null;
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) return null;
  if (typeof source !== "string" || !PUBLIC_SOURCES.has(source)) return null;
  if (kind === "paid_arrival" && !PAID_SOURCES.has(source)) return null;
  // A repeated provider ID stays one event per kind even if someone reopens
  // an ad landing URL on another page. Client assertions remain unverified.
  return { id: eventKey(kind, key), kind, source };
}

// Called only after the incoming provider webhook signature is verified.
// Twilio parent CallSid is the stable evidence identity; no phone or marketing
// source is inferred. Retries do not inflate counts.
export function verifiedIncomingCall(callSid: string, direction: string | null): EventEvidence | null {
  if (!/^CA[a-f0-9]{32}$/i.test(callSid)) return null;
  if (direction && direction.toLowerCase() !== "inbound") return null;
  return { id: eventKey("verified_incoming_call", callSid.toLowerCase()), kind: "verified_incoming_call", source: VERIFIED_PHONE_SOURCE };
}

export async function recordSourceFunnelEvent(event: EventEvidence) {
  const { db } = await import("../db/index.js");
  // Single bounded DB operation, no extra paid service or scheduled function.
  // Opportunistic retention: at most 200 expired keys removed per new event.
  // No other customer/lead/job/payment tables are mutated.
  await db.execute(sql`
    with expired as (
      delete from source_funnel_events where id in (
        select id from source_funnel_events
        where recorded_at < now() - interval '90 days'
        order by recorded_at limit 200
      )
    )
    insert into source_funnel_events (id,kind,source)
    values (${event.id},${event.kind},${event.source})
    on conflict (id) do nothing
  `);
}
