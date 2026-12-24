import type { Config } from "@netlify/functions";
import { getDeployStore } from "@netlify/blobs";
import { officeLine } from "../../lib/office-iphone.js";
import { publicWebhookUrl, validTwilioSignature } from "../../lib/twilio-voice.js";

export const OFFICE_IPHONE_STATUS_PATH = "/api/office-iphone-status";
const missed = new Set(["busy", "no-answer", "failed", "canceled"]);
const sid = /^CA[0-9a-f]{32}$/i;
const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export default async (req: Request) => {
  if (req.method !== "POST") return empty(405);
  const line = officeLine();
  if (process.env.DCA_OFFICE_IPHONE_LOG_OUTCOMES !== "1" || !line) return empty(404);
  if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return empty(415);

  const body = new URLSearchParams(await req.text());
  if (!validTwilioSignature(publicWebhookUrl(req, OFFICE_IPHONE_STATUS_PATH), body,
    req.headers.get("x-twilio-signature") || "", process.env.TWILIO_AUTH_TOKEN || "")) return empty(403);

  const account = process.env.TWILIO_ACCOUNT_SID;
  if (!account || body.get("AccountSid") !== account ||
      body.get("To") !== "client:" + line.identity ||
      body.get("Direction") !== "outbound-dial" ||
      body.get("CallbackSource") !== "call-progress-events") return empty(403);

  const parent = body.get("ParentCallSid") || "";
  const child = body.get("CallSid") || "";
  if (!sid.test(parent) || !sid.test(child) || parent === child) return empty(400);
  const status = body.get("CallStatus") || "";
  if (status !== "completed" && !missed.has(status)) return empty(204);

  // This is the pilot client leg outcome, not a Customer or a Lead.
  // Do not store callers, recording URLs, or the submitted form body.
  try {
    await getDeployStore("office-iphone-outcomes")
      .setJSON("outcomes/" + parent, {
        leg: child,
        outcome: status === "completed" ? "answered" : "missed",
        status,
        recordedAt: new Date().toISOString(),
      }, { onlyIfNew: true });
    return empty(204);
  } catch {
    console.warn("Could not persist office iPhone pilot call outcome");
    return empty(503);
  }
};

export const config: Config = { path: OFFICE_IPHONE_STATUS_PATH };
