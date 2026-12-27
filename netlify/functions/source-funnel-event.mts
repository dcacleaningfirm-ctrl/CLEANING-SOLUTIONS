import type { Config, Context } from "@netlify/functions";
import { CANONICAL_ORIGIN, isPrimaryFunnelSite, publicEvent, recordSourceFunnelEvent } from "../../lib/source-funnel.js";

function response(status: number) {
  return new Response(null, { status, headers: { "cache-control": "private, no-store" } });
}

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return response(405);
  // Public measurement is restricted to canonical production pages, not
  // secondary projects, previews, cross-site requests, or a manager page.
  if (!isPrimaryFunnelSite(context) || new URL(req.url).origin !== CANONICAL_ORIGIN || req.headers.get("origin") !== CANONICAL_ORIGIN) {
    return response(403);
  }
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return response(403);
  if (req.headers.get("sec-gpc") === "1" || req.headers.get("dnt") === "1") return response(204);
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type") || "")) return response(415);
  const length = Number(req.headers.get("content-length") || 0);
  if (!Number.isFinite(length) || length > 512) return response(413);
  // For chunked requests, stop reading at the same small cap. Never parse or
  // log a payload that could include inquiry/contact information.
  try {
    const reader = req.body?.getReader();
    if (!reader) return response(400);
    let total = 0;
    const parts: Uint8Array[] = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 512) { await reader.cancel(); return response(413); }
        parts.push(value);
      }
    } finally { reader.releaseLock(); }
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) { joined.set(part, offset); offset += part.byteLength; }
    let body: unknown;
    try { body = JSON.parse(new TextDecoder().decode(joined)); } catch { return response(400); }
    const event = publicEvent(body);
    if (!event) return response(400);
    await recordSourceFunnelEvent(event);
    return response(204);
  } catch {
    // Analytics failure must never interfere with calling or booking; callers
    // are not retried in a loop and no payload/account data is logged.
    return response(503);
  }
};

export const config: Config = {
  path: "/api/source-funnel-event",
  method: "POST",
  rateLimit: { action: "rate_limit", aggregateBy: "ip", windowSize: 60, windowLimit: 12 }
};
