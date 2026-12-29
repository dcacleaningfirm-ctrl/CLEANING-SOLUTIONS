import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";
import { extractVoiceTurn } from "../../lib/openai-voice.js";
import {
  JAMES_COMMERCIAL_NUMBER,
  SHACOLE_NUMBER,
  applyVoicePatch,
  fallbackVoiceTurn,
  fixedScopeAnswer,
  explicitVoiceService,
  explicitServiceChange,
  voiceMenuDigit,
  normalizeVoiceSpeech,
  hvacQuoteRequest,
  quoteOnlyService,
  quoteOnlyServiceMessage,
  namedVoicePromotion,
  residentialMoveReference,
  officePromoMessage,
  promotionService,
  voicePatchHasSignal,
  unsupportedVoiceScope,
  money,
  newVoiceCall,
  nextVoiceQuestion,
  stateIsBookable,
  type VoiceCallState
} from "../../lib/voice-agent.js";
import { bookVoiceAppointment, voiceDepositPaid } from "../../lib/voice-booking.js";
import {
  gather,
  gatherPayment,
  likelyCommercialRequest,
  likelyHumanRequest,
  publicWebhookUrl,
  say,
  transfer,
  twiml,
  validTwilioSignature
} from "../../lib/twilio-voice.js";

import {activityDetails,queueCallActivity,signedCallIdentity} from "../../lib/voice-call-activity.js";

const STORE = "voice-calls";

function atlantaToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  })
    .formatToParts(now)
    .reduce<Record<string, string>>((all, part) => {
      if (part.type !== "literal") all[part.type] = part.value;
      return all;
    }, {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "POST") return twiml("<Hangup/>", 405);
  const body = await req.text();
  const params = new URLSearchParams(body);
  const token = (process.env.TWILIO_AUTH_TOKEN || "").trim();
  const signature = req.headers.get("x-twilio-signature") || "";
  if (!token || !validTwilioSignature(publicWebhookUrl(req, "/api/voice/turn"), params, signature, token)) {
    return twiml("<Hangup/>", 403);
  }

  const callSid = String(params.get("CallSid") || "").trim();
  const caller = String(params.get("From") || "").trim();
  if (!callSid || !caller) return twiml("<Hangup/>", 400);
  const store = getStore({ name: STORE, consistency: "strong" });
  let state = (await store.get(callSid, { type: "json" }).catch(() => null)) as VoiceCallState | null;
  if (!state || Date.now() - new Date(state.updatedAt).getTime() > 2 * 60 * 60 * 1000) {
    state = newVoiceCall(callSid, caller);
  }

  const identity=signedCallIdentity(params);
  const capture=(route?:"office"|"james")=>{if(identity)queueCallActivity(_context,{...identity,route:route||"receptionist",detailTurn:state!.turn,details:activityDetails(state!)});};
  const finishCall=async(response:Response)=>{
    const xml=await response.clone().text();
    const route=xml.includes("<Number>"+JAMES_COMMERCIAL_NUMBER+"</Number>")?"james":xml.includes("<Number>"+SHACOLE_NUMBER+"</Number>")?"office":undefined;
    capture(route); await store.delete(callSid).catch(()=>undefined); return response;
  };
  const utterance = normalizeVoiceSpeech(String(params.get("SpeechResult") || params.get("Digits") || "").trim());
  if (state.pendingJobId && state.pendingDepositCents) {
    if (likelyHumanRequest(utterance) || utterance === "2") {
      return finishCall(twiml(transfer(SHACOLE_NUMBER, "I will connect you with the DCA office for live support."))
      );
    }
    const paid = await voiceDepositPaid(state.pendingJobId, state.pendingDepositCents).catch(() => false);
    if (paid) {
      return finishCall(twiml(
          `${say(
            "Thank you! Your deposit has been received. The DCA office will contact you to confirm your exact appointment time. Have a wonderful day!"
          )}<Hangup/>`
        )
      );
    }
    state.depositChecks += 1;
    state.updatedAt = new Date().toISOString();
    if (state.depositChecks >= 2) {
      return finishCall(twiml(
          `${say(
            "Your secure deposit link remains active in your text messages. After payment is received, the DCA office will contact you to confirm the appointment time. Thank you for calling DCA Cleaning Solutions!"
          )}<Hangup/>`
        )
      );
    }
    await store.setJSON(callSid, state);
    return twiml(
      `${gatherPayment(
        "I do not see the deposit yet. Please complete the secure payment link in your text messages, then say payment complete, or say office for live support."
      )}<Redirect method="POST">/api/voice/turn</Redirect>`
    );
  }
  if (!utterance) {
    state.emptyTurns += 1;
    state.updatedAt = new Date().toISOString();
    if (state.emptyTurns >= 2) {
      return finishCall(twiml(transfer(SHACOLE_NUMBER, "I could not hear a response. I will connect you with the DCA office for live support."))
      );
    }
    await store.setJSON(callSid, state);
    return twiml(`${gather("I did not hear that. Please say it again.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  if (likelyCommercialRequest(utterance)) {
    const detail=explicitVoiceService(utterance);
    state=applyVoicePatch(state,{service:detail || "commercial"},new Date(),utterance);
    return finishCall(twiml(
        transfer(
          JAMES_COMMERCIAL_NUMBER,
          "Thank you. I will connect you with James Alston, who handles DCA commercial services and quotes."
        )
      )
    );
  }

  if (likelyHumanRequest(utterance)) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER, "Certainly. I will connect you with the DCA office for live support."))
    );
  }

  const menuChoice=!state.service && params.get("Digits") ? voiceMenuDigit(params.get("Digits")!) : null;
  if(menuChoice==="office")return finishCall(twiml(transfer(SHACOLE_NUMBER,"Certainly. I will connect you with the DCA office.")));
  if(hvacQuoteRequest(utterance) || menuChoice==="hvac") {
    state=applyVoicePatch(state,{service:"hvac"},new Date(),utterance);
    return finishCall(twiml(transfer(SHACOLE_NUMBER,"We can help with HVAC tune-ups, maintenance and repair requests. The office will confirm the scope, technician availability and quote. I will connect you now.")));
  }
  const residentialMove=residentialMoveReference(utterance);
  if(residentialMove){state={...applyVoicePatch(state,{service:"move"},new Date(),utterance),quoteOnly:true,confirmed:false};return finishCall(twiml(transfer(SHACOLE_NUMBER,residentialMove+" The office will verify the scope and availability before booking.")));}
  const offer=namedVoicePromotion(utterance);
  if(offer) {
    state={...applyVoicePatch(state,{service:promotionService(offer)},new Date(),utterance),promotionCode:offer.code,quoteOnly:true,confirmed:false};
    return finishCall(twiml(transfer(SHACOLE_NUMBER,officePromoMessage(offer))));
  }
  const serviceRequest=explicitVoiceService(utterance);
  if(serviceRequest && quoteOnlyService(serviceRequest)) {
    state={...applyVoicePatch(state,{service:serviceRequest},new Date(),utterance),quoteOnly:true,confirmed:false};
    return finishCall(twiml(transfer(SHACOLE_NUMBER,quoteOnlyServiceMessage(serviceRequest))));
  }
  const scopeQuestion = nextVoiceQuestion(state);
  if (unsupportedVoiceScope(utterance) || (scopeQuestion?.startsWith("Is this one") && /^(?:no|nope|not sure|unsure|unknown)\b/i.test(utterance))) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER, "This request needs an office quote. I will connect you with live support.")));
  }
  const currentQuestion = scopeQuestion || "Please confirm the booking details.";
  let patch;
  try {
    const recognized = menuChoice || explicitServiceChange(state,utterance) || ((!state.service || !state.customerName) ? explicitVoiceService(utterance) : null);
    if(recognized) patch={service:recognized};
    else if(fixedScopeAnswer(state,utterance)) patch = {};
    else patch = await extractVoiceTurn({
      state,
      utterance,
      currentQuestion,
      today: atlantaToday()
    });
  } catch (error) {
    console.error("voice-turn AI extraction failed", error);
    patch = fallbackVoiceTurn(state, utterance, atlantaToday());
  }
  if(!voicePatchHasSignal(patch) && !fixedScopeAnswer(state,utterance) && !(state.service==="duct" && !state.promotionCode && /\b(?:sanitizer|dryer vent)\b/i.test(utterance))){
    state.emptyTurns+=1;
    state.updatedAt=new Date().toISOString();
    if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I want to make sure I understand your request. I will connect you with our office now.")));
    await store.setJSON(callSid,state);
    return twiml(`${gather("I am sorry, I did not understand. Please tell me what you need. "+currentQuestion)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  if (patch.wantsToEnd) {
    return finishCall(twiml(`${say("Thanks for calling DCA Cleaning Solutions. Have a wonderful day!")}<Hangup/>`)
    );
  }
  if (patch.wantsCommercial) {
    return finishCall(twiml(
        transfer(
          JAMES_COMMERCIAL_NUMBER,
          "Thank you. I will connect you with James Alston, who handles DCA commercial services and quotes."
        )
      )
    );
  }
  if (patch.wantsHuman) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER, "I will connect you with the DCA office for live support."))
    );
  }

  // A yes to any earlier question must not accidentally confirm the whole job.
  const wasFinalConfirmation = currentQuestion.startsWith("I have ");
  if (!wasFinalConfirmation) patch.confirmed = false;
  state = applyVoicePatch(state, patch, new Date(), utterance);
  capture();
  if(state.petTreatment || quoteOnlyService(state.service)){
    state={...state,quoteOnly:true,confirmed:false};
    return finishCall(twiml(transfer(SHACOLE_NUMBER,quoteOnlyServiceMessage(state.petTreatment?"pet_odor":state.service!))));
  }

  if (state.turn >= 12) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER, "I want to make sure this is handled correctly. I will connect you with the DCA office for live support."))
    );
  }

  if (stateIsBookable(state)) {
    try {
      const booked = await bookVoiceAppointment(state);
      if (booked.ok) {
        if (!booked.customerSms?.ok || !booked.officeSms?.ok) {
          return finishCall(twiml(
              transfer(
                SHACOLE_NUMBER,
                "I saved your request, but messaging could not be fully verified. I will connect you with the DCA office for live support."
              )
            )
          );
        }
        state.pendingJobId = booked.jobId;
        state.pendingDepositCents = booked.quote.depositCents;
        state.depositChecks = 0;
        state.updatedAt = new Date().toISOString();
        await store.setJSON(callSid, state);
        const spoken =
          `Thank you. I placed request number ${booked.jobId} on hold. ` +
          `The planning total is ${money(booked.quote.totalCents)}, and the required 20 percent deposit is ${money(
            booked.quote.depositCents
          )}. A secure payment link was submitted by text to the phone you are calling from. ` +
          `Open the text and pay the deposit now. When you finish, say payment complete. You can also say office for live support. ` +
          `After payment, the office will contact you to confirm the appointment time.`;
        return twiml(`${gatherPayment(spoken)}<Redirect method="POST">/api/voice/turn</Redirect>`);
      }

      if("officeReview" in booked && booked.officeReview) return finishCall(twiml(transfer(SHACOLE_NUMBER,booked.reason)));
      state.requestedDate = null;
      state.requestedWindow = null;
      state.confirmed = false;
      await store.setJSON(callSid, state);
      return twiml(
        `${gather(`${booked.reason}. Please choose a different date and say morning, afternoon, or late afternoon.`)}<Redirect method="POST">/api/voice/turn</Redirect>`
      );
    } catch (error) {
      console.error("voice booking failed", error);
      return finishCall(twiml(
          transfer(
            SHACOLE_NUMBER,
            "I could not safely place the appointment on the calendar. I will connect you with the DCA office for live support."
          )
        )
      );
    }
  }

  const question = nextVoiceQuestion(state);
  if (!question) {
    return finishCall(twiml(
        transfer(
          SHACOLE_NUMBER,
          "This request needs a custom quote. I will connect you with the DCA office for live support."
        )
      )
    );
  }
  await store.setJSON(callSid, state);
  return twiml(`${gather(question)}<Redirect method="POST">/api/voice/turn</Redirect>`);
};

export const config: Config = {
  path: "/api/voice/turn"
};
