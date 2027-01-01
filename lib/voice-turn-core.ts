import {remoteEstimateIntent} from "./estimate-intent.ts";
import {locationNumberQuestion,pendingLocationNumber,locationCorrectionText,standaloneStreetNumber,streetNumber} from "./voice-location-numbers.ts";
import {
  JAMES_COMMERCIAL_NUMBER,
  SHACOLE_NUMBER,
  applyVoicePatch,
  fallbackVoiceTurn,
  fixedScopeAnswer,
  explicitVoiceService,
  explicitCarpetAreaCount,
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
  finalVoiceConfirmation,
  quoteForVoiceState,
  type VoiceCallState
} from "./voice-agent.ts";
import {
  gather,
  gatherPayment,
  likelyCommercialRequest,
  likelyHumanRequest,
  vendorOfficeRequest,
  say,
  transfer,
  twiml
} from "./twilio-voice.ts";

import {cartItems, cartLabel, editVoiceCart, setVoiceCart, cartReviewQuestion, cartDone, cartProceed, cartPlanningTotal, contactReviewQuestion, applyContactReview, spokenCartServices, possibleDryerVent, unfinishedCartIntent, captureSpokenLocation, stateOnlyLocation} from "./voice-cart.ts";
import {voiceFaqAnswer} from "./voice-faq.ts";
import {CARPET_ADVICE_EXPLANATION,CARPET_CONDITION_QUESTION,carpetAdviceQuestion,carpetCondition,carpetAdviceRecommendation,carpetAdvicePrice,selectCarpetAdvice,acceptCarpetAdvice} from "./voice-carpet-advice.ts";
import {preferredVoiceTime} from "./voice-schedule.ts";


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

export interface VoiceTurnDependencies {
 store:{get(key:string,options:{type:"json"}):Promise<unknown>;setJSON(key:string,state:VoiceCallState):Promise<unknown>;delete(key:string):Promise<unknown>};
 capture(state:VoiceCallState,route?:"office"|"james"):void;
 extractVoiceTurn:typeof import("./openai-voice.ts").extractVoiceTurn;
 bookVoiceAppointment:typeof import("./voice-booking.ts").bookVoiceAppointment;
 voiceDepositPaid:typeof import("./voice-booking.ts").voiceDepositPaid;
 checkVoiceAvailability:typeof import("./voice-booking.ts").checkVoiceAvailability;
 voiceCalendarAlternatives:typeof import("./voice-booking.ts").voiceCalendarAlternatives;
}
function progressKey(s:VoiceCallState):string{
 const {turn,updatedAt,startedAt,emptyTurns,conversationAttempts,faqTurns, ...meaningful}=s;
 return JSON.stringify(meaningful);
}
export async function handleVoiceTurn(params:URLSearchParams,deps:VoiceTurnDependencies):Promise<Response>{
 let before:VoiceCallState|null=null,after:VoiceCallState|null=null,deleted=false;
 const store=deps.store;
 const response=await runVoiceTurn(params,{...deps,store:{
  get:async(key,options)=>{const result=await store.get(key,options);before=result?structuredClone(result as VoiceCallState):null;return result;},
  setJSON:async(key,state)=>{after=structuredClone(state);return store.setJSON(key,state);},
  delete:async(key)=>{deleted=true;return store.delete(key);}
 }});
 if(!deleted && before && after){
  const previous=before as VoiceCallState, current=after as VoiceCallState;
  const reply=await response.clone().text();
  if(reply.includes("<Gather")&&!current.pendingJobId){
   const unchanged=progressKey(previous)===progressKey(current)&&previous.faqTurns===current.faqTurns;
   // Even a parser which returns a syntactically valid but unchanged patch
   // cannot trap the caller; FAQ has its own independent finite question limit.
   if(unchanged&&previous.emptyTurns>=1){
    deps.capture(current,"office");await store.delete(current.callSid).catch(()=>undefined);
    return twiml(transfer(SHACOLE_NUMBER,"I want to make sure your request is handled correctly. I will connect you with the office rather than repeat the question."));
   }
   const retries=unchanged?Math.max(current.emptyTurns,previous.emptyTurns+1):0;
   if(current.emptyTurns!==retries){current.emptyTurns=retries;await store.setJSON(current.callSid,current);}
  }
 }
 return response;
}
async function runVoiceTurn(params:URLSearchParams,deps:VoiceTurnDependencies):Promise<Response>{
 const {store,extractVoiceTurn,bookVoiceAppointment,voiceDepositPaid,checkVoiceAvailability,voiceCalendarAlternatives}=deps;
 const callSid=String(params.get("CallSid")||"").trim(),caller=String(params.get("From")||"").trim();
  let state = (await store.get(callSid, { type: "json" }).catch(() => null)) as VoiceCallState | null;
  if (!state || Date.now() - new Date(state.updatedAt).getTime() > 2 * 60 * 60 * 1000) {
    state = newVoiceCall(callSid, caller);
  }

  const capture=(route?:"office"|"james")=>deps.capture(state!,route);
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
  state.conversationAttempts=(state.conversationAttempts||0)+1;
  if(!state.pendingJobId&&state.conversationAttempts>32)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I will connect you with the office to complete your request without repeating more questions.")));
  const utterance = normalizeVoiceSpeech(String(params.get("SpeechResult") || params.get("Digits") || "").trim());
  const rawConfidence=params.get("Confidence");
  const lowConfidence=rawConfidence!==null&&rawConfidence.trim()!==""&&Number.isFinite(Number(rawConfidence))&&Number(rawConfidence)<0.35;
  // A vendor/office request takes priority over service extraction, address
  // collection, commercial quote routing, and calendar/deposit logic.
  // Zero is a shortcut on the initial service menu only, never an address digit.
  const officeMenuDigit = params.get("Digits") === "0" && !state.service && !state.pendingJobId && !state.estimateOnly && !state.contactReviewPending;
  if (officeMenuDigit || (!lowConfidence && vendorOfficeRequest(utterance))) {
    return finishCall(twiml(transfer(SHACOLE_NUMBER,
      "Certainly. I will connect you directly with the DCA office.")));
  }
  if(!lowConfidence&&!state.pendingJobId && /\b(?:same[ -]day|today|already booked|existing appointment|already have an appointment)\b/i.test(utterance)){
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
  if (!utterance || lowConfidence) {
    state.emptyTurns += 1;
    state.updatedAt = new Date().toISOString();
    if (state.emptyTurns >= 2) {
      return finishCall(twiml(transfer(SHACOLE_NUMBER, "I could not hear a response. I will connect you with the DCA office for live support."))
      );
    }
    await store.setJSON(callSid, state);
    const retry=locationNumberQuestion(state)?("I did not hear that. "+locationNumberQuestion(state)):state.pendingDryerClarification?"I did not hear that. Did you mean dryer vent cleaning"+(cartItems(state).some(item=>item!=="dryer")?" as an add-on":"")+"? Please say yes or no.":"I did not hear that. Please say it again.";
    return twiml(`${gather(retry)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  // Estimate-only is sticky, cannot reach the calendar or deposit paths.
  // Commercial requests retain their existing office transfer.
  if ((state.estimateOnly || remoteEstimateIntent(utterance)) && !likelyCommercialRequest(utterance) && !likelyHumanRequest(utterance)) {
    const wasEstimate=state.estimateOnly===true;
    const previousService=state.service;
    state={...state,estimateOnly:true,quoteOnly:true,confirmed:false,requestedDate:null,requestedWindow:null,requestedMinute:undefined,preferredTimeText:undefined,scheduleCheckedKey:undefined,sameDayRequested:false,existingAppointmentRequested:false,cartReviewPending:false,contactReviewPending:true,turn:state.turn+1,updatedAt:new Date().toISOString()};
    const service=explicitVoiceService(utterance);
    if(!state.service && service)state={...state,service,cartServices:[service]};
    if(!wasEstimate && service)state.estimateScope=utterance.slice(0,200);
    else if(wasEstimate && !previousService && service)state.estimateScope=utterance.slice(0,200);
    else if(wasEstimate && state.service && !state.estimateScopeCollected){state.estimateScope=[state.estimateScope,utterance].filter(Boolean).join(" — ").slice(0,200);state.estimateScopeCollected=true;}
    else if(wasEstimate && state.service && !state.customerName){
      const name=spokenCallerName(state,utterance);
      if(name)state.customerName=name;
    }else if(wasEstimate && state.service){
      const pending=pendingLocationNumber(state);
      if(pending==="zip"&&finalVoiceConfirmation(utterance))state.zipConfirmed=true;
      else if(pending==="street"&&finalVoiceConfirmation(utterance))state.streetNumberConfirmed=true;
      else if(pending==="zip" && /^(?:no|incorrect|wrong)[.! ]*$/i.test(utterance))state={...state,zip:null,zipConfirmed:false};
      else {const changed=applyContactReview(state,utterance);if(changed)state={...changed,estimateOnly:true,quoteOnly:true};}
    }
    const follow=!state.service?"What cleaning or other service would you like a remote estimate for?":!state.estimateScopeCollected?"Please describe the scope, number of rooms or systems and any special concerns.":!state.customerName?"May I have your first and last name?":contactReviewQuestion(state);
    const policy=wasEstimate?"":"Of course. Residential estimates are prepared remotely using service details and optional property photos. No crew or deposit is being scheduled. ";
    if(!follow)return finishCall(twiml(transfer(SHACOLE_NUMBER,"Thank you. The office will review the scope and can request property photos to prepare your itemized remote estimate. No appointment or charge has been placed.")));
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(policy+follow)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  if(!state.quoteOnly && state.cartReviewed && !state.bookingIntentConfirmed && nextVoiceQuestion(state)?.startsWith("Are you ready to book") && !likelyCommercialRequest(utterance) && !likelyHumanRequest(utterance)){
    if(quoteForVoiceState(state) && /^(?:(?:yes[, ]+)?(?:book (?:the )?(?:actual )?service|book (?:the )?cleaning|i(?: am|'m) ready to book|ready to book|schedule (?:the )?(?:actual )?(?:service|cleaning))|(?:go ahead and book)(?: (?:the )?service)?)[.! ]*$/i.test(utterance)){
      state={...state,bookingIntentConfirmed:true,bookingIntentUnclear:0,confirmed:false,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
      await store.setJSON(callSid,state);capture();
      return scheduleReply(nextVoiceQuestion(state)||"Please tell me the preferred date and time for your service.");
    }
    const faq=voiceFaqAnswer(state,utterance);
    if(!faq && (state.bookingIntentUnclear||0)>=1){
      state={...state,quoteOnly:true,estimateOnly:true,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
      return finishCall(twiml(transfer(SHACOLE_NUMBER,"The office can prepare your remote estimate and clarify whether you want service. No appointment or deposit has been placed.")));
    }
    state={...state,bookingIntentUnclear:faq?0:(state.bookingIntentUnclear||0)+1,emptyTurns:0,...(faq?{faqTurns:(state.faqTurns||0)+1}:{}),updatedAt:new Date().toISOString()};
    if((state.faqTurns||0)>4)return finishCall(twiml(transfer(SHACOLE_NUMBER,"The office can answer more questions and confirm whether you want service. No appointment or deposit has been placed.")));
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather([faq,nextVoiceQuestion(state)].filter(Boolean).join(" "))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }

  // Capture explicit contact/location data before answering a compound FAQ.
  // Never infer a city from ZIP, and never interpret a state-only response as a city.
  const replyAfterLocation=async(ack:string,answer:string|null=null)=>{
    let follow=locationNumberQuestion(state!)||(state!.contactReviewPending?contactReviewQuestion(state!):nextVoiceQuestion(state!));
    if(!state!.contactReviewPending&&follow?.startsWith("I have ")&&contactReviewQuestion(state!)){
      state={...state!,contactReviewPending:true};follow=contactReviewQuestion(state);
    }
    if(!follow&&state!.contactReviewPending){
      state={...state!,contactReviewPending:false};
      if(state!.quoteOnly||state!.cartUncertain)return finishCall(twiml(transfer(SHACOLE_NUMBER,ack+" The office will confirm your itemized quote and availability.")));
      follow=nextVoiceQuestion(state!);
    }
    await store.setJSON(callSid,state!);capture();
    if(follow?.startsWith("I have ")&&!state!.contactReviewPending)return scheduleReply(follow);
    return twiml(`${gather([ack,answer,follow||"Please tell me any additional service details."].filter(Boolean).join(" "))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  };
  const pendingNumber=pendingLocationNumber(state);
  if(pendingNumber&&!state.cartReviewPending&&!state.carpetAdvice&&!state.pendingDryerClarification&&!likelyHumanRequest(utterance)&&!likelyCommercialRequest(utterance)){
    const question=locationNumberQuestion(state);
    const correct=finalVoiceConfirmation(utterance);
    if(correct&&(pendingNumber==="zip"||streetNumber(state.address||""))){
      state={...state,...(pendingNumber==="zip"?{zipConfirmed:true}:{streetNumberConfirmed:true}),confirmed:false,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
      return replyAfterLocation("Thank you. "+(pendingNumber==="zip"?"ZIP confirmed.":"Street number confirmed."));
    }
    const isNegative=/^(?:no|incorrect|that's wrong|that is wrong|wrong)(?:[.! ]*$|[,.! ]+)/i.test(utterance);
    const correction=locationCorrectionText(utterance);
    // A corrected value is a new unconfirmed candidate.
    if(pendingNumber==="zip"){
      const replacement=captureSpokenLocation({...state,zip:null,city:undefined},correction);
      if(replacement?.state.zip){
        state={...replacement.state,zipConfirmed:false,city:replacement.state.zip===state.zip?state.city:replacement.state.city};
        return replyAfterLocation("Thank you. Let me read that ZIP back.");
      }
      const other=captureSpokenLocation(state,utterance);
      if(other?.state.address&&!state.address){state=other.state;return replyAfterLocation(other.ack);}
    }else{
      const number=standaloneStreetNumber(correction);
      const old=streetNumber(state.address||"");
      if(number&&old){
        state={...state,address:number+state.address!.slice(old.length),streetNumberConfirmed:false,streetAddressCaptured:true,confirmed:false,scheduleCheckedKey:undefined,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
        return replyAfterLocation("Thank you. Let me read the corrected street number back.");
      }
      const replacement=captureSpokenLocation({...state,address:null},correction);
      if(replacement?.state.address){state={...replacement.state,streetNumberConfirmed:false};return replyAfterLocation("Thank you. Let me read the corrected street address back.");}
    }
    if(isNegative){
      state={...state,...(pendingNumber==="zip"?{zip:null,zipConfirmed:false,city:undefined}:{address:null,streetNumberConfirmed:false,streetAddressCaptured:false}),confirmed:false,scheduleCheckedKey:undefined,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
      await store.setJSON(callSid,state);capture();
      const prompt=pendingNumber==="zip"?"Please say the five ZIP digits one at a time.":"Please say the complete street address, with the street number one digit at a time.";
      return twiml(`${gather(prompt)}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    const faq=voiceFaqAnswer(state,utterance);
    if(faq){
      state={...state,faqTurns:(state.faqTurns||0)+1,updatedAt:new Date().toISOString(),confirmed:false};
      if(state.faqTurns!>6)return finishCall(twiml(transfer(SHACOLE_NUMBER,"The office can confirm the address and answer your questions.")));
      return replyAfterLocation("",faq);
    }
    state.emptyTurns+=1;state.updatedAt=new Date().toISOString();
    if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I could not confirm the location number. The office can review the address before booking.")));
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather("I did not get a clear confirmation. "+question)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  let locationAck="";
  const expectedLocation=state.contactReviewPending?contactReviewQuestion(state):nextVoiceQuestion(state);
  const collectingLocation=!state.cartReviewPending&&!state.pendingDryerClarification&&!state.carpetAdvice&&
    Boolean(expectedLocation&&(expectedLocation.startsWith("What is the five-digit ZIP")||expectedLocation.startsWith("What city is the service address")||expectedLocation.startsWith("What is the street address")||expectedLocation.startsWith("What street address")));
  if(collectingLocation&&!likelyHumanRequest(utterance)&&!likelyCommercialRequest(utterance)){
    if(state.contactReviewPending&&!state.city&&state.zip&&stateOnlyLocation(utterance)){
      state.emptyTurns+=1;state.updatedAt=new Date().toISOString();
      if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I have the location details you provided. The office can confirm the missing service city.")));
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather("Georgia is the state. What city is the service address in?")}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    const captured=captureSpokenLocation(state,utterance);
    if(captured){
      state=captured.state;locationAck=captured.ack;
      if(carpetAdviceQuestion(utterance)){
        // Persist the location even when the advice temporarily interrupts the step.
        await store.setJSON(callSid,state);capture();
      }else{
        return replyAfterLocation(locationAck,voiceFaqAnswer(state,utterance));
      }
    }
  }

  // Carpet treatment advice is a separate conversation, not a cart edit or
  // final booking consent. Return to the exact pending order/contact step.
  const resumeAfterAdvice=async(prefix:string)=>{
    const question=state!.cartReviewPending?cartReviewQuestion(state!):state!.contactReviewPending?contactReviewQuestion(state!):nextVoiceQuestion(state!);
    await store.setJSON(callSid,state!);capture();
    if(question?.startsWith("I have ")&&!state!.cartReviewPending)return scheduleReply(question);
    return twiml(`${gather(prefix+" "+(question||"What else can I help you with?"))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  };
  if(!state.pendingDryerClarification&&!likelyHumanRequest(utterance)&&!likelyCommercialRequest(utterance)){
    if(carpetAdviceQuestion(utterance)){
      const condition=carpetCondition(utterance);
      state={...state,carpetAdvice:condition?{phase:"choice",choice:condition}:{phase:"condition"},confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString(),emptyTurns:0};
      await store.setJSON(callSid,state);
      return twiml(`${gather((locationAck?locationAck+" ":"")+CARPET_ADVICE_EXPLANATION+" "+(!condition&&/\b(?:how much|price|cost|rate|compare|difference)\b/i.test(utterance)?"The five-room steam package is $184, deep is $259 and deep with pet enzyme is $319, each including one environmental fee for its defined scope. ":"")+(condition?carpetAdviceRecommendation(state,condition):CARPET_CONDITION_QUESTION))}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    if(state.carpetAdvice?.phase==="condition"){
      if(/^(?:skip|no thanks|never mind|keep (?:my|the) (?:order|request))[.! ]*$/i.test(utterance)){
        state={...state,carpetAdvice:undefined,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
        return resumeAfterAdvice("Of course. I have not changed your request.");
      }
      const condition=carpetCondition(utterance);
      if(condition){
        state={...state,carpetAdvice:{phase:"choice",choice:condition},turn:state.turn+1,updatedAt:new Date().toISOString(),confirmed:false,emptyTurns:0};
        await store.setJSON(callSid,state);
        return twiml(`${gather(carpetAdviceRecommendation(state,condition))}<Redirect method="POST">/api/voice/turn</Redirect>`);
      }
      const other=voiceFaqAnswer(state,utterance);
      if(other){state={...state,faqTurns:(state.faqTurns||0)+1,updatedAt:new Date().toISOString()};await store.setJSON(callSid,state);return twiml(`${gather(other+" "+CARPET_CONDITION_QUESTION)}<Redirect method="POST">/api/voice/turn</Redirect>`);}
      // If the caller cannot describe condition, offer assessment without
      // forcing a transfer or changing the original order.
      state={...state,carpetAdvice:{phase:"choice",choice:"assessment"},turn:state.turn+1,updatedAt:new Date().toISOString(),confirmed:false};
      await store.setJSON(callSid,state);
      return twiml(`${gather(carpetAdviceRecommendation(state,"assessment"))}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    if(state.carpetAdvice?.phase==="choice"&&state.carpetAdvice.choice){
      const choice=state.carpetAdvice.choice;
      if(acceptCarpetAdvice(utterance,choice)){
        const selection=selectCarpetAdvice(state,choice);
        state={...selection,turn:state.turn+1,updatedAt:new Date().toISOString(),confirmed:false};
        const explanation=choice==="assessment"?"I have kept your original request unchanged.":"I noted your selection. "+(state.quoteOnly||!cartPlanningTotal(state)?carpetAdvicePrice(state,choice):"");
        return resumeAfterAdvice(explanation);
      }
      if(/^(?:no|no thanks|no thank you|keep (?:my|the) (?:order|request|steam cleaning)|skip|not now)[.! ]*$/i.test(utterance)){
        state={...state,carpetAdvice:undefined,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
        return resumeAfterAdvice("No problem. Your request remains unchanged.");
      }
      const other=voiceFaqAnswer(state,utterance);
      if(other){state={...state,faqTurns:(state.faqTurns||0)+1,updatedAt:new Date().toISOString()};await store.setJSON(callSid,state);return twiml(`${gather(other+" Would you like me to request the recommended option? Please say yes or no.")}<Redirect method="POST">/api/voice/turn</Redirect>`);}
      // Ambiguity is not permission. Cancel advice after an unclear reply
      // instead of trapping the caller or transferring the whole order.
      state={...state,carpetAdvice:undefined,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
      return resumeAfterAdvice("I did not get a clear yes, so I have not changed your request.");
    }
  }

  // A plausible ASR substitution is not an actual service selection. Confirm
  // only that specific item, and never treat "yes" here as final booking consent.
  const dryerQuestion=()=>cartItems(state!).some(item=>item!=="dryer")
    ?"Did you mean dryer vent cleaning as an add-on? Please say yes or no."
    :"Did you mean dryer vent cleaning? Please say yes or no.";
  if(state.pendingDryerClarification&&!likelyHumanRequest(utterance)){
    const positive=finalVoiceConfirmation(utterance)||/^(?:yes,? )?(?:add )?(?:the )?dryer vent(?: cleaning)?[.! ]*$/i.test(utterance);
    const negative=/^(?:no|no thanks|no thank you|not dryer vent|not that)[.! ]*$/i.test(utterance);
    if(positive){
      state={...state,pendingDryerClarification:false,awaitingCartItem:false,confirmed:false,emptyTurns:0};
      const items=cartItems(state);
      if(items.some(item=>item!=="dryer")){
        if(!items.includes("dryer"))state=setVoiceCart(state,{items:[...items,"dryer"],uncertain:false,removed:false},"add dryer vent cleaning");
        else state={...state,cartReviewPending:true,cartReviewed:false,turn:state.turn+1};
        await store.setJSON(callSid,state);capture();
        const price=cartPlanningTotal(state);
        return twiml(`${gather((items.includes("dryer")?"Dryer vent cleaning is already on your request.":"I have added dryer vent cleaning to your request.")+ (price?" "+price:"")+" Repairs and parts are not included. Would you like to add or remove anything? Say done to continue.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
      }
      state=applyVoicePatch(state,{service:"dryer"},new Date(),"dryer vent cleaning");
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather(nextVoiceQuestion(state)||"Is this your only cleaning service?")}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    if(negative){
      state={...state,pendingDryerClarification:false,awaitingCartItem:false,confirmed:false,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather(state.cartReviewPending?"No problem. Would you like to add or remove anything? Say done to continue.":nextVoiceQuestion(state)||"Which service would you like?")}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    state.emptyTurns+=1;state.updatedAt=new Date().toISOString();
    if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I could not confirm which additional service you need. The office can review your existing request and arrange a callback if needed.")));
    await store.setJSON(callSid,state);
    return twiml(`${gather("I want to be sure I heard you correctly. "+dryerQuestion())}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  if(possibleDryerVent(utterance)&&!likelyHumanRequest(utterance)&&!likelyCommercialRequest(utterance)&&!unsupportedVoiceScope(utterance)){
    // Retain independently clear carpet scope even if the other phrase was misheard.
    if(!state.service&&spokenCartServices(utterance).includes("carpet")){
      state=setVoiceCart(state,{items:["carpet"],uncertain:false,removed:false},utterance);
    }
    state={...state,pendingDryerClarification:true,awaitingCartItem:false,confirmed:false,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
    await store.setJSON(callSid,state);capture();
    return twiml(`${gather(dryerQuestion())}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  if(cartItems(state).length&&!likelyHumanRequest(utterance)&&!likelyCommercialRequest(utterance)&&!voiceFaqAnswer(state,utterance)){
    const unknownEdit=/\b(?:add|also|include)\b/i.test(utterance)&&!spokenCartServices(utterance).length&&!cartDone(utterance)&&!dryerPlacementChoice(utterance);
    if(unfinishedCartIntent(utterance)||unknownEdit){
      state={...state,awaitingCartItem:true,confirmed:false,updatedAt:new Date().toISOString(),turn:state.turn+1};
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather("Of course. What additional service would you like?")}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    if(state.awaitingCartItem&&!spokenCartServices(utterance).length){
      if(cartDone(utterance)||cartProceed(utterance)){
        state={...state,awaitingCartItem:false,confirmed:false,emptyTurns:0,turn:state.turn+1,updatedAt:new Date().toISOString()};
        if(!state.cartReviewPending){await store.setJSON(callSid,state);capture();return twiml(`${gather(nextVoiceQuestion(state)||"What else can I help you with?")}<Redirect method="POST">/api/voice/turn</Redirect>`);}
      }else{
        state.emptyTurns+=1;state.updatedAt=new Date().toISOString();
        if(state.emptyTurns>=2)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I did not catch the additional service. The office can help review the request.")));
        await store.setJSON(callSid,state);
        return twiml(`${gather("What service did you want to add? You can say dryer vent cleaning, air ducts, or done.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
      }
    }
  }

  // A statement of requested services followed by a question is still an order
  // request; preserve it before answering the bundled inclusions.
  const compoundParts=utterance.match(/^(.+?)(?:[.!]\s*|\s+)(what(?:'s| is| are| does)|how much|how do)\b/i);
  const orderPart=compoundParts?.[1]||"";
  const compoundEdit=orderPart&&spokenCartServices(orderPart).length>=2&&!/^(?:what|how|can|could|do|does)\b/i.test(orderPart)?editVoiceCart(state,orderPart):null;
  if(compoundEdit&&!likelyHumanRequest(utterance)&&!likelyCommercialRequest(utterance)){
   state=setVoiceCart(state,compoundEdit,orderPart);
   await store.setJSON(callSid,state);capture();
   const answer=voiceFaqAnswer(state,utterance.slice(orderPart.length).replace(/^[.! ]+/,"").trim())||cartPlanningTotal(state);
   return twiml(`${gather((answer||"I have your requested services on the list.")+" Would you like to add or remove anything? Say done to continue.")}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  // Questions are answered using bounded catalog facts without changing the
  // cart, name, confirmed status, appointment, or payment. Resume the same step.
  if(!likelyHumanRequest(utterance)){
    const answer=voiceFaqAnswer(state,utterance);
    if(answer){
      const count=(state.faqTurns||0)+1;
      state={...state,faqTurns:count,updatedAt:new Date().toISOString(),confirmed:false};
      if(count>6)return finishCall(twiml(transfer(SHACOLE_NUMBER,"I want to make sure all your questions are answered accurately. I will connect you with the DCA office.")));
      const follow=state.cartReviewPending?"Would you like to add or remove anything? Say done to continue.":state.contactReviewPending?contactReviewQuestion(state):nextVoiceQuestion(state);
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
  const stageQuestion=nextVoiceQuestion(state);
  const expectedDuctChoice=!state.cartReviewPending&&!state.contactReviewPending&&state.service==="duct"&&!state.promotionCode&&stageQuestion?.startsWith("Would you like complete air duct")&&/\b(?:saniti[sz](?:er|e|ation)|complete)\b/i.test(utterance)&&!spokenCartServices(utterance).includes("dryer");
  const expectedScopeAnswer=!state.cartReviewPending&&!state.contactReviewPending&&(
    stageQuestion?.startsWith("Is this one") && fixedScopeAnswer(state,utterance) ||
    stageQuestion?.startsWith("Do you need pet") && /^(?:no|nope|none|yes|yeah|yep)[.! ]*$/i.test(utterance));
  const edit=expectedDuctChoice||expectedScopeAnswer||state.cartReviewPending&&(cartDone(utterance)||cartProceed(utterance))?null:editVoiceCart(state,utterance);
  if(edit && !likelyCommercialRequest(utterance)){
    const updated=setVoiceCart(state,edit,utterance);
    const duplicate=spokenCartServices(utterance).length>0&&cartItems(state).join("|")===cartItems(updated).join("|")&&state.carpetAreas===updated.carpetAreas&&Boolean(state.masterSizePending)===Boolean(updated.masterSizePending)&&Boolean(state.cartUncertain)===Boolean(updated.cartUncertain)&&!edit.removed;
    if(duplicate){
      state={...state,turn:state.turn+1,updatedAt:new Date().toISOString()};
      const question=state.cartReviewPending?"Would you like to add or remove anything? Say done to continue.":state.contactReviewPending?contactReviewQuestion(state):nextVoiceQuestion(state);
      await store.setJSON(callSid,state);capture();
      return twiml(`${gather("That service is already on your list. "+(question||"Please tell me what you would like to change."))}<Redirect method="POST">/api/voice/turn</Redirect>`);
    }
    state={...updated,awaitingCartItem:false};
    capture();
    await store.setJSON(callSid,state);
    return twiml(`${gather(cartReviewQuestion(state))}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  if(state.cartReviewPending && !likelyHumanRequest(utterance)){
    if((cartDone(utterance)||cartProceed(utterance)) && cartItems(state).length){
      state={...state,cartReviewPending:false,cartReviewed:true,confirmed:false,turn:state.turn+1,updatedAt:new Date().toISOString()};
      if(state.quoteOnly||state.cartUncertain){
        const contact=contactReviewQuestion(state);
        if(contact){state.contactReviewPending=true;await store.setJSON(callSid,state);capture();return twiml(`${gather(contact)}<Redirect method="POST">/api/voice/turn</Redirect>`);}
        return finishCall(twiml(transfer(SHACOLE_NUMBER,"Your request includes "+cartLabel(cartItems(state))+". The office will provide one itemized quote and confirm availability. I will connect you now.")));
      }
      const follow=nextVoiceQuestion(state);
      if(follow?.startsWith("I have ") && contactReviewQuestion(state)){state.contactReviewPending=true; await store.setJSON(callSid,state);capture();return twiml(`${gather(contactReviewQuestion(state)!)}<Redirect method="POST">/api/voice/turn</Redirect>`);}
      await store.setJSON(callSid,state);capture();
      const price=cartPlanningTotal(state);
      if(price&&follow&&!follow.startsWith("I have ")){
       return twiml(`${gather(price+" "+follow)}<Redirect method="POST">/api/voice/turn</Redirect>`);
      }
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
    if(recognized){
      if(recognized==="carpet"&&state.service!=="carpet"&&explicitCarpetAreaCount(utterance)){
        state=setVoiceCart(state,{items:["carpet"],uncertain:false,removed:false},utterance);
        state={...state,cartReviewPending:false,cartReviewed:false};
        await store.setJSON(callSid,state);capture();
        return twiml(`${gather(nextVoiceQuestion(state)||"What carpet cleaning details should I note?")}<Redirect method="POST">/api/voice/turn</Redirect>`);
      }
      patch={service:recognized};
    }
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
    else if(expectedDuctChoice)patch={};
    else if(currentQuestion.startsWith("Is this one")&&fixedScopeAnswer(state,utterance)) patch = {};
    else if(currentQuestion.startsWith("I have ")&&finalVoiceConfirmation(utterance)) patch={confirmed:true};
    else if(currentQuestion.startsWith("What is the five-digit")||currentQuestion.startsWith("What is the street address"))patch={};
    else if(currentQuestion.startsWith("Do you need pet")||currentQuestion.startsWith("How many carpeted")){
      patch=fallbackVoiceTurn(state,utterance,atlantaToday());
    }
    else if(currentQuestion.startsWith("What specific date")){
      const fallback=fallbackVoiceTurn(state,utterance,atlantaToday());
      patch=voicePatchHasSignal(fallback)?fallback:await extractVoiceTurn({state,utterance,currentQuestion,today:atlantaToday()});
    }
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
  if(!voicePatchHasSignal(patch) && !(currentQuestion.startsWith("Is this one")&&fixedScopeAnswer(state,utterance)) && !(state.service==="duct" && !state.promotionCode && /\b(?:sanitizer|dryer vent)\b/i.test(utterance))){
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
  if (!wasFinalConfirmation || !finalVoiceConfirmation(utterance)) patch.confirmed = false;
  const wasFixedScope=currentQuestion.startsWith("Is this one");
  const wasFixed=state.fixedScopeConfirmed;
  const prior=state;
  // Limit model extraction fields to the active question; routine answers
  // cannot overwrite an earlier service, customer, date or price.
  if(currentQuestion.startsWith("What specific date"))patch={requestedDate:patch.requestedDate,requestedWindow:patch.requestedWindow,wantsToEnd:patch.wantsToEnd,wantsHuman:patch.wantsHuman};
  if(currentQuestion.startsWith("What time would you prefer"))patch={requestedWindow:patch.requestedWindow};
  if(currentQuestion.startsWith("How many carpeted"))patch={carpetAreas:patch.carpetAreas};
  if(currentQuestion.startsWith("Do you need pet"))patch={petTreatment:patch.petTreatment};
  if(wasFinalConfirmation)patch={confirmed:patch.confirmed};
  if(wasFixedScope)patch={};

  state = applyVoicePatch(state, patch, new Date(), utterance);
  if(!wasFixedScope && !wasFixed && state.fixedScopeConfirmed)state.fixedScopeConfirmed=false;
  capture();
  const deepOutsideScope=["FIVEDEEP","FIVEPET"].includes(state.requestedFiveRoomOffer||"")&&Boolean(state.carpetAreas&&state.carpetAreas>5);
  if(state.petTreatment || quoteOnlyService(state.service) || deepOutsideScope){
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
  if(question && (question.startsWith("I have ")||question.startsWith("What specific date")||question.startsWith("Are you ready to book")||question.includes("What time would you prefer")) && !state.cartReviewed){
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
  if(question.startsWith("What specific date") && !cartPlanningTotal(prior) && cartPlanningTotal(state)){
   return twiml(`${gather(cartPlanningTotal(state)+" "+question)}<Redirect method="POST">/api/voice/turn</Redirect>`);
  }
  return scheduleReply(question);
};
