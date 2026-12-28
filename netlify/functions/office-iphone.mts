import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { employees } from "../../db/schema.js";
import { readSessionCookie } from "../../lib/manager-session.js";
import { officeLine, incomingVoiceToken } from "../../lib/office-iphone.js";
import { validTwilioSignature, publicWebhookUrl, twiml, say } from "../../lib/twilio-voice.js";

const reply = (value: unknown, status = 200) => Response.json(value, {status, headers:{"Cache-Control":"no-store"}});
const unavailable = () => twiml(say("The DCA Pro office line is unavailable.") + "<Hangup/>");

export default async (req: Request, context: Context) => {
  const line = officeLine();
  if (req.method !== "POST") return reply({error:"POST required"}, 405);
  const active = async () => {
    if (!line) return false;
    const [employee] = await db.select({active:employees.active, temporary:employees.mustChangePin})
      .from(employees).where(eq(employees.id, line.employeeId)).limit(1);
    return employee?.active && !employee.temporary;
  };
  const store = () => getStore({name:"office-iphone", consistency:"strong"});
  // This dedicated Twilio number is wired separately from the live office route.
  if (req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(await req.text());
    const secret = process.env.TWILIO_AUTH_TOKEN || "";
    if (!validTwilioSignature(publicWebhookUrl(req, "/api/office-iphone"), params, req.headers.get("x-twilio-signature") || "", secret)) return twiml("<Hangup/>",403);
    if (!line || params.get("AccountSid") !== process.env.TWILIO_ACCOUNT_SID || params.get("To") !== line.number || params.get("Direction") !== "inbound") return twiml("<Hangup/>",403);
    // Same provider CallSid dedupe as the automated receptionist; count the
    // signed incoming attempt even if this iPhone is offline, not an answered
    // call. Never delay or change the existing call routing.
    if (typeof context?.waitUntil === "function") context.waitUntil(Promise.resolve().then(async () => {
      const { verifiedIncomingCall, recordSourceFunnelEvent, isPrimaryFunnelSite } = await import("../../lib/source-funnel.js");
      if (!isPrimaryFunnelSite(context)) return;
      const event = verifiedIncomingCall(params.get("CallSid") || "", params.get("Direction"));
      if (event) await recordSourceFunnelEvent(event);
    }).catch(() => console.warn("Incoming office call measurement unavailable")));
    if (!(await active()) || await store().get(line.identity) !== "available") return unavailable();
    const status = process.env.DCA_OFFICE_IPHONE_LOG_OUTCOMES === "1"
      ? ' statusCallback="/api/office-iphone-status" statusCallbackMethod="POST" statusCallbackEvent="completed"'
      : "";
    return twiml(`<Dial timeout="25" answerOnBridge="true"><Client${status}>${line.identity}</Client></Dial><Hangup/>`);
  }
  const session = await readSessionCookie(req);
  if (!session) return reply({error:"Sign in to DCA Pro."},401);
  if (!line) return reply({error:"The iPhone calling line still needs provider setup."},503);
  if (session.employeeId !== line.employeeId || !(await active())) return reply({error:"This account is not assigned to the office phone."},403);
  const {action} = await req.json().catch(() => ({}));
  if (action === "token") {
    const token = incomingVoiceToken(line.identity);
    return token ? reply({token}) : reply({error:"The Apple voice push credential and Twilio signing key must be configured."},503);
  }
  if (action !== "available" && action !== "offline") return reply({error:"Invalid phone action."},400);
  await store().set(line.identity, action);
  return reply({ok:true});
};
export const config: Config = {path:"/api/office-iphone"};
