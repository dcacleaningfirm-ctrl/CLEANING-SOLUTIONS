import { sql } from "drizzle-orm";
import type { VoiceCallState } from "./voice-agent.js";
import {CARPET_TREATMENT_LABELS} from "./voice-carpet-advice.ts";
import { isPrimaryFunnelSite } from "./source-funnel.js";

const STATUS = new Set(["queued","initiated","ringing","in-progress","completed","busy","no-answer","failed","canceled"]);
const FINAL = new Set(["completed","busy","no-answer","failed","canceled"]);
export const callReviewStatuses = ["unreviewed","callback_needed","reviewed","test","not_inquiry"] as const;
type Route = "receptionist" | "office" | "james";
export type CallActivity = {callSid:string;caller:string;carrierStatus?:string;durationSeconds?:number;route?:Route;dialStatus?:string;dialStage?:number;detailTurn?:number;details?:Record<string,unknown>};

export function signedCallIdentity(params:URLSearchParams, requireInbound=false):CallActivity|null {
  const sid=(params.get("CallSid")||"").trim();
  const caller=(params.get("From")||"").trim();
  const direction=(params.get("Direction")||"").trim().toLowerCase();
  if (!/^CA[a-f0-9]{32}$/i.test(sid) || !caller || caller.length>40 ||
      !(/^(?:\+?[0-9]{3,20}|anonymous|unknown|restricted|unavailable|private)$/i.test(caller)) ||
      params.get("ParentCallSid") || (direction && direction!=="inbound") || (requireInbound && direction!=="inbound")) return null;
  return {callSid:"CA"+sid.slice(2).toLowerCase(),caller};
}

// Only a trusted, signed Twilio parent call status callback supplies its carrier status.
export function parseCallStatus(params:URLSearchParams):CallActivity|null {
  const base=signedCallIdentity(params,true);
  const status=(params.get("CallStatus")||"").trim().toLowerCase();
  if(!base || !STATUS.has(status))return null;
  const raw=params.get("CallDuration");
  const duration=raw && /^\d{1,8}$/.test(raw) ? Number(raw) : undefined;
  return {...base,carrierStatus:status,...(FINAL.has(status)&&duration!==undefined?{durationSeconds:duration}:{})};
}
export function activityDetails(state:VoiceCallState):Record<string,unknown> {
  const details:Record<string,unknown>={};
  // This is a scheduler draft, not verified identity or a confirmed quote.
  if(state.customerName)details.customerName=state.customerName.slice(0,120);
  if(state.service)details.service=(state.cartServices?.length?state.cartServices.join(", "):state.service)+(state.carpetTreatmentRequested?" — "+CARPET_TREATMENT_LABELS[state.carpetTreatmentRequested]:"");
  if(state.promotionCode)details.promotionCode=state.promotionCode;
  if(state.city)details.city=state.city;
  // Retain only a caller-supplied street parsed at the location step, not an arbitrary raw address.
  if(state.address&&state.streetAddressCaptured)details.address=state.address.slice(0,160);
  if(state.callbackConfirmed)details.callbackConfirmed=true;
  if(state.callbackPhone)details.callbackPhone=state.callbackPhone;
  if(state.reportedSource)details.reportedSource=state.reportedSource;
  if(state.estimateOnly){details.estimateOnly=true;if(state.estimateScope)details.estimateScope=state.estimateScope.slice(0,200);}
  if(state.zip && /^\d{5}$/.test(state.zip))details.zip=state.zip;
  if(state.requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(state.requestedDate))details.requestedDate=state.requestedDate;
  if(state.requestedWindow)details.requestedWindow=state.requestedWindow;
  if(state.preferredTimeText)details.preferredTime=state.preferredTimeText;
  if(state.sameDayRequested)details.sameDayRequested=true;
  if(state.existingAppointmentRequested)details.existingAppointmentRequested=true;
  if(state.carpetAreas && state.carpetAreas<=40)details.carpetAreas=state.carpetAreas;
  return details;
}

export function dialActivity(params:URLSearchParams,stage:1|2,route?:Route):CallActivity|null {
  const base=signedCallIdentity(params);
  const status=(params.get("DialCallStatus")||"").trim().toLowerCase();
  if(!base || !FINAL.has(status))return null;
  return {...base,route,dialStatus:status,dialStage:stage};
}

// Do not create leads/customers/payments. Retry/out-of-order events share the
// CallSid, and late ingress/turn events cannot erase a terminal carrier result.
export async function recordCallActivity(event:CallActivity) {
  const {db}=await import("../db/index.js");
  await db.execute(sql`
    insert into voice_call_activity(call_sid,caller,carrier_status,duration_seconds,route,dial_status,dial_stage,detail_turn,details)
    values (${event.callSid},${event.caller},${event.carrierStatus||"received"},${event.durationSeconds??null},
      ${event.route||"unknown"},${event.dialStatus??null},${event.dialStage??0},${event.detailTurn??-1},${JSON.stringify(event.details||{})}::jsonb)
    on conflict(call_sid) do update set
      updated_at=now(),
      carrier_status=case
        when voice_call_activity.carrier_status in ('completed','busy','no-answer','failed','canceled') then voice_call_activity.carrier_status
        when excluded.carrier_status in ('completed','busy','no-answer','failed','canceled') then excluded.carrier_status
        when excluded.carrier_status='in-progress' then excluded.carrier_status
        when excluded.carrier_status='ringing' and voice_call_activity.carrier_status not in ('in-progress') then excluded.carrier_status
        when excluded.carrier_status in ('queued','initiated') and voice_call_activity.carrier_status='received' then excluded.carrier_status
        else voice_call_activity.carrier_status end,
      duration_seconds=coalesce(voice_call_activity.duration_seconds,excluded.duration_seconds),
      route=case when excluded.route='james' then 'james'
        when excluded.route='office' and voice_call_activity.route in ('unknown','receptionist') then 'office'
        when excluded.route='receptionist' and voice_call_activity.route='unknown' then 'receptionist'
        else voice_call_activity.route end,
      dial_status=case when excluded.dial_stage>voice_call_activity.dial_stage then excluded.dial_status
        else coalesce(voice_call_activity.dial_status,excluded.dial_status) end,
      dial_stage=greatest(voice_call_activity.dial_stage,excluded.dial_stage),
      details=case when excluded.detail_turn>voice_call_activity.detail_turn then excluded.details else voice_call_activity.details end,
      detail_turn=greatest(voice_call_activity.detail_turn,excluded.detail_turn)
  `);
}
export function queueCallActivity(context:{site?:{id?:string};waitUntil?:(p:Promise<unknown>)=>void},event:CallActivity|null) {
  if(!event || !isPrimaryFunnelSite(context) || typeof context.waitUntil!=="function")return;
  context.waitUntil(recordCallActivity(event).catch(()=>console.warn("Signed call activity write unavailable")));
}
