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
  spokenCallerName,
  masterAreaAnswer,
  dryerPlacementChoice,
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
import { bookVoiceAppointment, voiceDepositPaid, checkVoiceAvailability, voiceCalendarAlternatives } from "../../lib/voice-booking.js";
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

import {cartItems, cartLabel, editVoiceCart, setVoiceCart, cartReviewQuestion, cartDone, contactReviewQuestion, applyContactReview, spokenCartServices} from "../../lib/voice-cart.js";
import {voiceFaqAnswer} from "../../lib/voice-faq.js";
import {preferredVoiceTime} from "../../lib/voice-schedule.js";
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
  const scheduleReply=async(question:string)=>{
    if(!question.startsWith("I have "))return twiml(`${gather(question)}<Redirect method="POST">/api/voice/turn</Redirect>`);
    const key=[state!.requestedDate,state!.requestedWindow,state!.requestedMinute,state!.promotionCode,state!.carpetAreas,state!.city,state!.zip,state!.address].join("|");
    if(state!.scheduleCheckedKey!==key){
      try{
        const result=await checkVoiceAvailability(state!);
        if(!result.available){
          if(result.officeReview){state={...state!,sameDayRequested:state!.requestedDate===atlantaToday()||state!.sameDayRequested,turn:state!.turn+1};return finishCall(twiml(transfer(SHACOLE_NUMBER,result.reason+" The office will check your requested time and service details.")));}
          const options=await voiceCalendarAlternatives(state!);
          if(!options.length)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I could not verify a suitable calendar opening. The office will check crew and travel availability.")));
          state={...state!,requestedDate:null,requestedWindow:null,requestedMinute:undefined,preferredTimeText:state!.preferredTimeText||undefined,scheduleCheckedKey:undefined,confirmed:false,turn:state!.turn+1,updatedAt:new Date().toISOString()};
          await store.setJSON(callSid,state);capture();
          return twiml(`${gather((result.reason||"That requested window is unavailable")+". The calendar currently shows these tentative openings: "+options.join("; ")+". The office must confirm travel and crew availability. Which specific date and time would you prefer?")}<Redirect method="POST">/api/voice/turn</Redirect>`);
        }
        state={...state!,scheduleCheckedKey:key,confirmed:false};
        await store.setJSON(callSid,state);capture();
      }catch{return finishCall(twiml(transfer(SHACOLE_NUMBER,"I cannot verify the booked calendar right now. The office will confirm crew and travel availability.")));}
    }
    return twiml(`${gather("The booked calendar shows this tentative opening. The office will confirm crew availability and travel. "+question)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  };
  const utterance = normalizeVoiceSpeech(String(params.get("SpeechResult") || params.get("Digits") || "").trim());
  if(!state.pendingJobId && /\b(?:same[ -]day|today|already booked|existing appointment|already have an appointment)\b/i.test(utterance)){
    if(/\b(?:already booked|existing appointment|already have an appointment)\b/i.test(utterance))state.existingAppointmentRequested=true;
    if(/\b(?:same[ -]day|today)\b/i.test(utterance)){state.requestedDate=atlantaToday();state.sameDayRequested=true;}
  }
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

  // Questions are answered using bounded catalog facts without changing the
  // cart, name, confirmed status, appointment, or payment. Resume the same step.
  if(!likelyHumanRequest(utterance)){
    const answer=voiceFaqAnswer(state,utterance);
    if(answer){
      const count=(state.faqTurns||0)+1;
      state={...state,faqTurns:count,updatedAt:new Date().toISOString(),confirmed:false};
      if(count>6)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I want to make sure all your questions are answered accurately. I will connect you with the DCA office.")));
      const follow=state.cartReviewPending?cartReviewQuestion(state):state.contactReviewPending?contactReviewQuestion(state):nextVoiceQuestion(state);
      await store.setJSON(callSid,state);
      return twiml(`${gather(answer+" "+(follow||"Please tell me what service you would like to request."))}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
  }
  // Resolve the single dryer placement question before a bare "add-on"
  // is treated as an unknown cart edit. A named additional service still goes
  // through the cart path, retaining the dryer in that same request.
  if(state.service==="dryer" && !state.dryerPlacement && dryerPlacementChoice(utterance) && !spokenCartServices(utterance).some(item=>item!=="dryer")){
    state=applyVoicePatch(state,{},new Date(),utterance);
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(nextVoiceQuestion(state)||"Please tell me what cleaning you need.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  // Cart edits precede any single-service extraction or transfer. An unpriced
  // mixed cart remains one neutral office-review request, not a paid booking.
  const edit=editVoiceCart(state,utterance);
  if(edit && !likelyCommercialRequest(utterance)){
    state=setVoiceCart(state,edit,utterance);
    capture();
    await store.setJSON(callSid,state);
    return twiml(`${gather(cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  if(state.cartReviewPending && !likelyHumanRequest(utterance)){
    if(cartDone(utterance) && cartItems(state).length){
      state={...state,cartReviewPending:false,cartReviewed:true,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
      if(state.quoteOnly||state.cartUncertain){
        const contact=contactReviewQuestion(state);
        if(contact){state.contactReviewPending=true;await store.setJSON(callSid,state);capture();return twiml(`${gather(contact)}<Redirect method="POST">/api/voice/turn</Redirect>`);}
        return finishCall(twiml(transfer(SHACOLE_NUMBER,"Your request includes "+cartLabel(cartItems(state))+". The office will provide one itemized quote and confirm availability. I will connect you now.")));
      }
      const follow=nextVoiceQuestion(state);
      if(follow?.startsWith("I have ") && contactReviewQuestion(state)){state.contactReviewPending=true; await store.setJSON(callSid,state);capture();return twiml(`${gather(contactReviewQuestion(state)!)}<Redirect method="POST">/api/voice/turn</Redirect>`);}
      await store.setJSON(callSid,state);capture();
      return scheduleReply(follow||"Please tell me more about the requested service.");
    }
    state.emptyTurns+=1;state.updatedAt=new Date().toISOString();
    if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"The office will review your service list and confirm the details.")));
    await store.setJSON(callSid,state);
    return twiml(`${gather(cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  if(state.contactReviewPending && !likelyHumanRequest(utterance)){
    const changed=applyContactReview(state,utterance);
    if(changed){
      state=changed;
      const question=contactReviewQuestion(state);
      if(!question){
        state={...state,contactReviewPending:false,confirmed:false};
        if(state.callbackDifferent)return finishCall(twiml(transfer(SHACOLE_NUMBER,"Thank you. The office will verify your alternate callback number before sending any payment link.")));
        if(state.quoteOnly || state.cartUncertain)return finishCall(twiml(transfer(SHACOLE_NUMBER,"Your request includes "+cartLabel(cartItems(state))+". The office will provide one itemized quote and confirm availability. I will connect you now.")));
        await store.setJSON(callSid,state);capture();
        return scheduleReply(nextVoiceQuestion(state)||"The office will confirm your service details.");
      }
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather(question)}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    state.emptyTurns+=1;state.updatedAt=new Date().toISOString();
    if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"The office will confirm your contact details.")));
    await store.setJSON(callSid,state);
    return twiml(`${gather(contactReviewQuestion(state)||"Please repeat your answer.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  if (likelyCommercialRequest(utterance)) {
    const detail=explicitVoiceService(utterance);
    state=applyVoicePatch(state,{service:detail || "commercial"},new Date(),utterance);
    if(edit)state={...state,cartServices:edit.items,quoteOnly:true};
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
    state={...state,cartServices:cartItems(state),cartReviewPending:true,quoteOnly:true};
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather("The office can review HVAC tune-ups, maintenance, repair and refrigerant requests. "+cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  const residentialMove=residentialMoveReference(utterance);
  if(residentialMove){state={...applyVoicePatch(state,{service:"move"},new Date(),utterance),quoteOnly:true,cartServices:["move"],cartReviewPending:true,cartUncertain:true,confirmed:false};await store.setJSON(callSid,state);capture();return twiml(`${gather(residentialMove+" "+cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);}
  const offer=namedVoicePromotion(utterance);
  if(offer) {
    state={...applyVoicePatch(state,{service:promotionService(offer)},new Date(),utterance),promotionCode:offer.code,quoteOnly:true,confirmed:false};
    state={...state,cartServices:cartItems(state),cartReviewPending:true,cartUncertain:true};await store.setJSON(callSid,state);capture();
    return twiml(`${gather(officePromoMessage(offer).replace(" I will connect you now.","")+" "+cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  const serviceRequest=explicitVoiceService(utterance);
  if(serviceRequest && quoteOnlyService(serviceRequest)) {
    state={...applyVoicePatch(state,{service:serviceRequest},new Date(),utterance),quoteOnly:true,confirmed:false};
    state={...state,cartServices:cartItems(state),cartReviewPending:true,confirmed:false};
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  const scopeQuestion = nextVoiceQuestion(state);
  if (unsupportedVoiceScope(utterance) || (scopeQuestion?.startsWith("Is this one") && /^(?:no|nope|not sure|unsure|unknown)\b/i.test(utterance))) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER, "This request needs an office quote. I will connect you with live support.")));
  }
  const currentQuestion = scopeQuestion || "Please confirm the booking details.";
  if(!state.requestedWindow && state.requestedDate && currentQuestion.includes("What time would you prefer")){
    const preference=preferredVoiceTime(utterance);
    if(preference && !preference.window){
      if(state.preferredTimeText===preference.preference)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I noted your preferred time. The office will check whether that exact time fits the route.")));
      state={...state,preferredTimeText:preference.preference||undefined,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather(nextVoiceQuestion(state)||"Please choose a booking window.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
  }
  let patch;
  try {
    const repeated=spokenCartServices(utterance);
    const recognized = menuChoice || explicitServiceChange(state,utterance) || (!state.service ? explicitVoiceService(utterance) : null);
    const repeatsService=state.service && repeated.length>0 && repeated.every(item=>cartItems(state).includes(item)) && /^(?:(?:i (?:need|want)|please) )?(?:dryer vent|air duct|carpet|upholstery|area rug|mattress)(?: cleaning)?[.! ]*$/i.test(utterance);
    if(repeatsService){
      await store.setJSON(callSid,state);
      return twiml(`${gather("Yes, I have "+cartLabel(cartItems(state))+". "+currentQuestion)}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    if(recognized) patch={service:recognized};
    else if(state.service==="dryer"&&!state.dryerPlacement){const choice=dryerPlacementChoice(utterance);if(choice){state=applyVoicePatch(state,{},new Date(),utterance);await store.setJSON(callSid,state);capture();return twiml(`${gather(nextVoiceQuestion(state)||"Please tell me what cleaning you need.")}<Redirect method="POST">/api/voice/turn</Redirect>`);}patch={};}
    else if(!state.customerName && state.service){
      const name=spokenCallerName(state,utterance);
      patch=name?{customerName:name}:{};
    }
    else if(!state.service){
      const name=spokenCallerName(state,utterance);
      patch=name?{customerName:name}:{};
    }
    else if(state.masterSizePending && currentQuestion.startsWith("You mentioned a master bedroom")){const count=masterAreaAnswer(state,utterance);patch=count?{carpetAreas:count}:{};}
    else if(!state.requestedWindow && state.requestedDate && currentQuestion.includes("What time would you prefer")){const time=preferredVoiceTime(utterance);patch=time?.window?{requestedWindow:time.window}:{};}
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
  if(patch.customerName && !spokenCallerName(state,utterance))patch.customerName=null;
  if(patch.requestedWindow && !preferredVoiceTime(utterance)?.window)patch.requestedWindow=null;
  if (!wasFinalConfirmation || !/^(?:yes|yeah|yep|correct|confirm|confirmed|that is correct|that's correct|that is right|that's right|yes please)[.! ]*$/i.test(utterance.trim())) patch.confirmed = false;
  state = applyVoicePatch(state, patch, new Date(), utterance);
  capture();
  if(state.petTreatment || quoteOnlyService(state.service)){
    const items=cartItems(state);if(state.petTreatment&&!items.includes("pet_odor"))items.push("pet_odor");
    state={...state,cartServices:items,cartReviewPending:true,quoteOnly:true,confirmed:false};
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  if (state.turn >= 22) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER, "I want to make sure this is handled correctly. I will connect you with the DCA office for live support."))
    );
  }

  if(state.confirmed && state.existingAppointmentRequested)return finishCall(twiml(transfer(SHACOLE_NUMBER,"The office will verify your existing appointment and check whether the requested add-on fits the crew and route. No new appointment or deposit is being placed.")));
  if(state.confirmed && (!state.cartReviewed || !state.city || !state.callbackConfirmed || !state.sourceAsked || !state.scheduleCheckedKey))state.confirmed=false;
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
      state.requestedMinute = undefined;
      state.confirmed = false;
      await store.setJSON(callSid, state);
      return twiml(
        `${gather(`${booked.reason}. Please choose a different date and specific time.`)}<Redirect method="POST">/api/voice/turn</Redirect>`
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
  if(question?.startsWith("I have ") && !state.cartReviewed){
    state={...state,cartServices:cartItems(state),cartReviewPending:true,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  if(question?.startsWith("I have ") && contactReviewQuestion(state)){
    state={...state,contactReviewPending:true,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(contactReviewQuestion(state)!)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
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
  return scheduleReply(question);
};

export const config: Config = {
  path: "/api/voice/turn"
};
