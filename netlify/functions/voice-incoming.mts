import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";
import { newVoiceCall, nextVoiceQuestion, SHACOLE_NUMBER } from "../../lib/voice-agent.js";
import {
  gather,
  publicWebhookUrl,
  say,
  transfer,
  twiml,
  validTwilioSignature
} from "../../lib/twilio-voice.js";

import {queueCallActivity,signedCallIdentity} from "../../lib/voice-call-activity.js";

const STORE = "voice-calls";

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return twiml("<Hangup/>", 405);
  const body = await req.text();
  const params = new URLSearchParams(body);
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const signature = req.headers.get("x-twilio-signature") || "";

  if (!token) {
    return twiml(
      transfer(
        SHACOLE_NUMBER,
        "The automated receptionist is not configured yet. I will connect you with the DCA office."
      )
    );
  }
  if (!validTwilioSignature(publicWebhookUrl(req, "/api/voice/incoming"), params, signature, token)) {
    return twiml("<Hangup/>", 403);
  }

  const callSid = String(params.get("CallSid") || "").trim();
  const caller = String(params.get("From") || "").trim();
  if (!callSid || !caller) return twiml("<Hangup/>", 400);

  const activity=signedCallIdentity(params);
  if(activity)queueCallActivity(context,{...activity,route:"receptionist"});

  // This is signed provider evidence of an incoming call, not of an answered
  // call or a paid-ad source. Capture once without delaying the greeting or
  // changing any routing/notification behavior.
  if (typeof context.waitUntil === "function") context.waitUntil(Promise.resolve().then(async () => {
    const { verifiedIncomingCall, recordSourceFunnelEvent, isPrimaryFunnelSite } = await import("../../lib/source-funnel.js");
    if (!isPrimaryFunnelSite(context)) return;
    const event = verifiedIncomingCall(callSid, params.get("Direction"));
    if (event) await recordSourceFunnelEvent(event);
  }).catch(() => console.warn("Incoming call measurement unavailable")));

  try {
    const state = newVoiceCall(callSid, caller);
    await getStore({ name: STORE, consistency: "strong" }).setJSON(callSid, state, {onlyIfNew:true});
    // Never hold up or interrupt the greeting for a notification.
    if (typeof context.waitUntil === "function") context.waitUntil(Promise.resolve().then(async () => {
      const claim = await getStore({name:"voice-incoming-alerts",consistency:"strong"}).setJSON(callSid,true,{onlyIfNew:true});
      if (claim.modified) {
        const {alertOfficePhone} = await import("../../lib/owner-push.js");
        await alertOfficePhone("An incoming DCA business call is being processed.", "leads");
      }
    }).catch(() => console.warn("Incoming call push unavailable")));
    const firstQuestion = nextVoiceQuestion(state) || "How may I help you today?";
    return twiml(
      `${say(
        "Thanks for calling DCA Cleaning Solutions! I am your automated scheduling assistant, and I can help you book cleaning or dryer vent service, and connect you with the office for HVAC tune-ups, maintenance and repair quotes. I can also connect you with the DCA office for live support."
      )}${gather(
        firstQuestion
      )}<Redirect method="POST">/api/voice/turn</Redirect>`
    );
  } catch (error) {
    console.error("voice-incoming failed", error);
    return twiml(
      transfer(SHACOLE_NUMBER, "I am having trouble starting the scheduler. I will connect you with the DCA office for live support.")
    );
  }
};

export const config: Config = {
  path: "/api/voice/incoming"
};
