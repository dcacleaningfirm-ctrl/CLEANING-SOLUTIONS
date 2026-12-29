import {getStore} from "@netlify/blobs";
import type {Config,Context} from "@netlify/functions";
import {extractVoiceTurn} from "../../lib/openai-voice.js";
import {bookVoiceAppointment,voiceDepositPaid,checkVoiceAvailability,voiceCalendarAlternatives} from "../../lib/voice-booking.js";
import {publicWebhookUrl,twiml,validTwilioSignature} from "../../lib/twilio-voice.js";
import {activityDetails,queueCallActivity,signedCallIdentity} from "../../lib/voice-call-activity.js";
import {handleVoiceTurn} from "../../lib/voice-turn-core.js";
export default async (req:Request,context:Context)=>{
 if(req.method!=="POST")return twiml("<Hangup/>",405);
 const params=new URLSearchParams(await req.text()),token=(process.env.TWILIO_AUTH_TOKEN||"").trim();
 const signature=req.headers.get("x-twilio-signature")||"";
 if(!token||!validTwilioSignature(publicWebhookUrl(req,"/api/voice/turn"),params,signature,token))return twiml("<Hangup/>",403);
 if(!params.get("CallSid")?.trim()||!params.get("From")?.trim())return twiml("<Hangup/>",400);
 const identity=signedCallIdentity(params);
 return handleVoiceTurn(params,{
  store:getStore({name:"voice-calls",consistency:"strong"}),extractVoiceTurn,bookVoiceAppointment,voiceDepositPaid,checkVoiceAvailability,voiceCalendarAlternatives,
  capture:(state,route)=>{if(identity)queueCallActivity(context,{...identity,route:route||"receptionist",detailTurn:state.turn,details:activityDetails(state)});}
 });
};
export const config:Config={path:"/api/voice/turn"};
