import { isSameDayAppointment, calendarBounds, candidateDays, candidateMinutes, windowForMinute, legacyWindowMinute, fitsOperatingHours, minuteLabel, calendarClashes, type CalendarStop } from "./voice-schedule.js";
import { checkServiceAddressText } from "./service-area-check.js";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { reserveVoiceBooking, dispatchReservedSms } from "./voice-booking-guard.js";
import { getStore } from "@netlify/blobs";
import { db } from "../db/index.js";
import {
  customers,
  employees,
  jobEvents,
  jobItems,
  jobs,
  leadEvents,
  leads,
  notifications,
  payments
} from "../db/schema.js";
import { ingestLead } from "./lead-intake.js";
import { normalizePhone, sendSms } from "./notify.js";
import { ensureVoicePaymentLink, voicePaymentUrl } from "./voice-payment.js";
import {
  SHACOLE_NUMBER,
  appointmentTime,
  money,
  quoteForVoiceState,
  stateIsBookable,
  needsStainNotice,
  STAIN_NOTICE,
  appointmentTimeLabel,
  type VoiceCallState
} from "./voice-agent.js";

const ACTIVE_STATUSES = ["scheduled", "en_route", "in_progress"];

function durationFor(state: VoiceCallState): number {
  if (state.promotionCode==="DUCTDRY525") return 240;
  if (["FIVEDRY229","FIVEDEEP","FIVEPET"].includes(state.promotionCode||"")) return 180; // same 180-minute planning hold as web FIVE* checkout
  if (state.service === "duct") return 180;
  if (state.service === "move") return 240;
  return 120;
}

function configuredCrewId(): number | null {
  const value = Number(process.env.VOICE_BOOKING_CREW_ID || "");
  return Number.isInteger(value) && value > 0 ? value : null;
}

function capacity(): number {
  const value = Number(process.env.VOICE_BOOKING_CAPACITY || "1");
  return Number.isInteger(value) && value > 0 && value <= 10 ? value : 1;
}

export async function checkVoiceAvailability(state: VoiceCallState, reader: Pick<typeof db,"select"> = db): Promise<{
  available: boolean;
  at?: Date;
  durationMinutes?: number;
  assignedTo?: number | null;
  reason?: string;
  officeReview?: boolean;
}> {
  const at = appointmentTime(state);
  if (!at) return { available: false, reason: "That appointment date or time could not be read" };
  const now = Date.now();
  if (isSameDayAppointment(at,new Date(now))) return {available:false,officeReview:true,reason:"Same-day service needs an office check of crew, van and travel availability. I cannot verify a same-day opening automatically."};
  if (at.getTime() < now + 60 * 60 * 1000) {
    return { available: false, reason: "Appointments need at least one hour of lead time" };
  }
  if (at.getTime() > now + 60 * 86400_000) {
    return { available: false, reason: "Appointments can be booked up to sixty days ahead" };
  }
  const localWeekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short"
  }).format(at);
  if (localWeekday === "Sun") {
    return { available: false, reason: "DCA does not schedule Sunday appointments" };
  }

  const durationMinutes = durationFor(state);
  const minute=state.requestedMinute??legacyWindowMinute(state.requestedWindow!);
  if (!fitsOperatingHours(minute,durationMinutes)) {
    return { available:false, reason:"That service would run outside DCA's 9 AM to 6 PM service day" };
  }

  let assignedTo = configuredCrewId();
  if (assignedTo) {
    const [crew] = await reader
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.id, assignedTo), eq(employees.active, true)))
      .limit(1);
    if (!crew) return {available:false,officeReview:true,reason:"The configured booking crew is not currently verified as available for assignments."};
  }

  const bounds=calendarBounds(at,durationMinutes);
  const startIso=bounds.start.toISOString(),endIso=bounds.end.toISOString();
  // A named crew cannot be double-booked. The broader capacity setting only
  // applies when the office has not pinned voice bookings to one employee.
  const slotCapacity = assignedTo ? 1 : capacity();
  const clashes = await reader
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        inArray(jobs.status, ACTIVE_STATUSES),
        assignedTo ? or(eq(jobs.assignedTo, assignedTo),isNull(jobs.assignedTo)) : undefined,
        sql`${jobs.scheduledFor} < ${endIso}::timestamp`,
        sql`${jobs.scheduledFor} + make_interval(mins => ${jobs.durationMinutes}) > ${startIso}::timestamp`
      )
    )
    .limit(slotCapacity);

  return {
    available: clashes.length < slotCapacity,
    at,
    durationMinutes,
    assignedTo,
    reason: clashes.length < slotCapacity ? undefined : "That calendar window overlaps a booking or its reserved travel buffer"
  };
}

export async function voiceCalendarAlternatives(state:VoiceCallState):Promise<string[]>{
 if(!state.requestedDate)return [];
 const duration=durationFor(state);
 const now=Date.now();
 const assignedTo=configuredCrewId();
 if(assignedTo){
  const [crew]=await db.select({id:employees.id}).from(employees).where(and(eq(employees.id,assignedTo),eq(employees.active,true))).limit(1);
  if(!crew)return [];
 }
 const candidates:{at:Date;label:string}[]=[];
 for(const day of candidateDays(state.requestedDate,new Date(now))){
  for(const minute of candidateMinutes(duration)){
   if(day===state.requestedDate&&minute===(state.requestedMinute??(state.requestedWindow?legacyWindowMinute(state.requestedWindow):-1)))continue;
   const at=appointmentTime({...state,requestedDate:day,requestedWindow:windowForMinute(minute),requestedMinute:minute});
   if(at&&at.getTime()>=now+3600000&&at.getTime()<=now+60*86400000)candidates.push({at,label:day+" at "+minuteLabel(minute)});
  }
 }
 if(!candidates.length)return [];
 // One bounded calendar query for all alternatives, rather than a separate
 // database call per half-hour. The final reservation still rechecks under lock.
 const first=calendarBounds(candidates[0].at,duration).start.toISOString();
 const last=calendarBounds(candidates[candidates.length-1].at,duration).end.toISOString();
 const rows=await db.select({at:jobs.scheduledFor,durationMinutes:jobs.durationMinutes,crewId:jobs.assignedTo}).from(jobs).where(and(
  inArray(jobs.status,ACTIVE_STATUSES),
  assignedTo?or(eq(jobs.assignedTo,assignedTo),isNull(jobs.assignedTo)):undefined,
  sql`${jobs.scheduledFor} < ${last}::timestamp`,
  sql`${jobs.scheduledFor} + make_interval(mins => ${jobs.durationMinutes}) > ${first}::timestamp`
 ));
 const stops:CalendarStop[]=rows.flatMap(row=>row.at?[{...row,at:row.at}]:[]);
 // Read out only three alternatives per turn; no cap on jobs/day.
 return candidates.filter(candidate=>!calendarClashes({at:candidate.at,durationMinutes:duration,stops,crewId:assignedTo,capacity:capacity()})).slice(0,3).map(candidate=>candidate.label);
}

// Mark the attempt before contacting the provider. An ambiguous outcome is
// deliberately retained as failed/unverified for office review, never resent automatically.
async function recordSms(input: {
  jobId: number; customerId: number; recipient: string; body: string; kind: string;
}) {
  return dispatchReservedSms({
    reserve:async()=>{
      const [attempt]=await db.insert(notifications).values({
        jobId:input.jobId,customerId:input.customerId,kind:input.kind,channel:"sms",
        recipient:normalizePhone(input.recipient) || input.recipient,body:input.body,
        status:"failed",error:"SMS attempt reserved; delivery not verified. Do not automatically resend."
      }).returning({id:notifications.id});
      return attempt.id;
    },
    send:()=>sendSms({to:input.recipient,body:input.body}),
    record:async(id,result)=>{
      await db.update(notifications).set({status:result.ok?"sent":"failed",provider:result.provider,providerRef:result.providerRef,error:result.error}).where(eq(notifications.id,id));
    }
  });
}

export async function voiceDepositPaid(jobId: number, requiredCents: number): Promise<boolean> {
  const [row] = await db
    .select({ value: sql<number>`cast(coalesce(sum(${payments.amountCents}), 0) as int)` })
    .from(payments)
    .where(and(eq(payments.jobId, jobId), eq(payments.status, "paid")));
  return Number(row?.value || 0) >= requiredCents;
}

export async function bookVoiceAppointment(state: VoiceCallState) {
  const quote = quoteForVoiceState(state);
  if (!quote || !stateIsBookable(state) || state.existingAppointmentRequested || !state.cartReviewed || !state.city || !state.callbackConfirmed || !state.sourceAsked) return { ok:false as const, reason:"This request needs an office quote",officeReview:true };
  const [existing] = await db.select({id:leads.id,jobId:leads.jobId}).from(leads)
    .where(and(eq(leads.source,"phone"),eq(leads.sourceRef,state.callSid))).limit(1);
  if(existing) return {ok:false as const,reason:"This call already has a request. The office will verify the appointment and any deposit link.",officeReview:true};
  const serviceAreaError = await checkServiceAddressText(
    [state.address, state.city, state.zip].filter(Boolean).join(", "), state.zip || undefined
  );
  if (serviceAreaError) return { ok: false as const, reason: serviceAreaError.error };

  const availability = await checkVoiceAvailability(state);
  if (!availability.available || !availability.at || !availability.durationMinutes) {
    return { ok: false as const, reason: availability.reason || "That time is unavailable",officeReview:availability.officeReview };
  }

  // Atomic, durable claim before any customer, lead, job, SMS or payment-link write.
  // Never release it after a failure: an unknown result needs office reconciliation.
  const store=getStore({name:"voice-booking-claims",consistency:"strong"});
  const claimed=await reserveVoiceBooking(state.callSid,async key=>(await store.setJSON(key,{createdAt:new Date().toISOString()},{onlyIfNew:true})).modified);
  if(!claimed) return {ok:false as const,reason:"This booking is already being handled; the office will verify it.",officeReview:true};
  const intake = await ingestLead({
    source: "phone",
    sourceRef: state.callSid,
    formName: "twilio-ai-receptionist",
    campaign: "DCA AI receptionist",
    status: "new",
    customerName: state.customerName,
    phone: state.callerPhone,
    address: state.address,
    city: state.city,
    state: "GA",
    zip: state.zip,
    contactMethod: "Phone",
    service: quote.promotion.name,
    serviceDetail: quote.items.map((item) => `${item.label}: ${money(item.amountCents)}`).join("; "),
    promotionCode: quote.promotion.code,
    promotionName: quote.promotion.name,
    quantities: state.carpetAreas ? { "Carpeted areas": state.carpetAreas } : null,
    subtotalCents: quote.totalCents,
    totalCents: quote.totalCents,
    requestedDate: state.requestedDate,
    requestedTime: appointmentTimeLabel(state),
    customerNotes:
      `Booked by DCA automated receptionist. 20% deposit of ${money(quote.depositCents)} is required before confirmation.` +
      (state.petTreatment ? " Pet enzyme and odor treatment requested." : ""),
    raw: { channel: "voice", callSid: state.callSid, automatedAssistant: true, requestedServices: state.cartServices || [state.service], callerReportedSource:state.reportedSource || null, callbackConfirmed:state.callbackConfirmed===true, stainNoticeAcknowledged:state.confirmed && needsStainNotice(state.cartServices || [state.service!]) }
  });

  if(intake.lead.jobId || !intake.customer) return {ok:false as const,reason:"The office must verify this request.",officeReview:true};
  const customerId=intake.customer.id;
  // All voice bookings serialize their final slot check and job creation. The
  // claim also covers the independent lead intake that occurred above.
  const reserved=await db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('voice-booking-calendar'))`);
    const fresh=await checkVoiceAvailability(state,tx);
    if(!fresh.available || !fresh.at || !fresh.durationMinutes) return null;
    const [job]=await tx.insert(jobs).values({
      customerId,assignedTo:fresh.assignedTo || null,serviceType:quote.promotion.name,
      status:"scheduled",priceCents:quote.totalCents,scheduledFor:fresh.at,
      durationMinutes:fresh.durationMinutes,source:"phone",bookedBy:null,address:state.address,
      notes:`AI voice booking from call ${state.callSid}. Appointment held pending a 20% deposit of ${money(quote.depositCents)}.`+(needsStainNotice(state.cartServices||[state.service!])?" Customer confirmed disclosure: "+STAIN_NOTICE:"")
    }).returning({id:jobs.id});
    await tx.update(leads).set({jobId:job.id,status:"scheduled",updatedAt:new Date()}).where(eq(leads.id,intake.lead.id));
    await tx.insert(jobItems).values(quote.items.map(item=>({...item,jobId:job.id})));
    await tx.insert(jobEvents).values({jobId:job.id,kind:"created",message:`Appointment held by DCA automated receptionist from call ${state.callSid}; deposit pending`});
    await tx.insert(leadEvents).values({leadId:intake.lead.id,kind:"converted",message:`DCA automated receptionist held this request as job #${job.id}; 20% deposit pending`});
    await tx.update(customers).set({lastActivityAt:new Date()}).where(eq(customers.id,customerId));
    return {job,at:fresh.at,assignedTo:fresh.assignedTo};
  });
  if(!reserved) return {ok:false as const,reason:"That appointment is no longer available. The office will review your request.",officeReview:true};
  const {job}=reserved;
  const {alertJobAssignment}=await import("./owner-push.js");
  await alertJobAssignment(reserved.assignedTo,job.id).catch(()=>console.warn("Voice booking assignment alert unavailable"));

  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(reserved.at);
  const paymentLink = await ensureVoicePaymentLink({
    jobId: job.id,
    customerId: intake.customer.id,
    amountCents: quote.depositCents
  });
  const paymentUrl = voicePaymentUrl(paymentLink.token);
  const customerMessage =
    `DCA Cleaning Solutions: we are holding ${when} for ${quote.promotion.name}. ` +
    `Planning total ${money(quote.totalCents)}; required 20% deposit ${money(quote.depositCents)}. ` +
    `Pay the deposit securely here: ${paymentUrl} ` +
    `After payment, the DCA office will contact you to confirm the appointment time. ` +
    `Questions: (470) 485-3123. Job #${job.id}.`;
  const officeMessage =
    `New DCA AI booking: ${state.customerName}, ${state.callerPhone}, ${state.address}, ZIP ${state.zip}. ` +
    `${quote.promotion.name}${state.petTreatment ? " + pet enzyme/odor treatment" : ""}; ${when}. ` +
    `Total ${money(quote.totalCents)}, deposit due ${money(quote.depositCents)}. Job #${job.id}.`;

  const [customerSms, officeSms] = await Promise.all([
    recordSms({
      jobId: job.id,
      customerId: intake.customer.id,
      recipient: state.callerPhone,
      body: customerMessage,
      kind: "voice_booking_hold"
    }),
    recordSms({
      jobId: job.id,
      customerId: intake.customer.id,
      recipient: SHACOLE_NUMBER,
      body: officeMessage,
      kind: "office_voice_booking_alert"
    })
  ]);

  return {
    ok: true as const,
    jobId: job.id,
    leadId: intake.lead.id,
    duplicate: false,
    quote,
    at: reserved.at,
    customerSms,
    officeSms,
    paymentUrl
  };
}
