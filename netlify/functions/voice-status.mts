import type {Config,Context} from "@netlify/functions";
import {publicWebhookUrl,validTwilioSignature} from "../../lib/twilio-voice.js";
import {parseCallStatus,recordCallActivity} from "../../lib/voice-call-activity.js";
import {isPrimaryFunnelSite,verifiedIncomingCall,recordSourceFunnelEvent} from "../../lib/source-funnel.js";

export default async (req:Request,context:Context)=>{
  if(req.method!=="POST")return new Response(null,{status:405});
  const params=new URLSearchParams(await req.text());
  const token=(process.env.TWILIO_AUTH_TOKEN||"").trim();
  if(!token || !validTwilioSignature(publicWebhookUrl(req,"/api/voice/status"),params,req.headers.get("x-twilio-signature")||"",token))
    return new Response(null,{status:403});
  if(!isPrimaryFunnelSite(context))return new Response(null,{status:403});
  const activity=parseCallStatus(params);
  if(!activity) return new Response(null,{status:400});
  try {
    await recordCallActivity(activity);
    const event=verifiedIncomingCall(activity.callSid,params.get("Direction"));
    if(event && typeof context.waitUntil==="function")context.waitUntil(recordSourceFunnelEvent(event).catch(()=>console.warn("Signed call measurement unavailable")));
    return new Response(null,{status:204});
  }
  catch { console.warn("Signed call status write unavailable"); return new Response(null,{status:503}); }
};
export const config:Config={path:"/api/voice/status",method:"POST"};
