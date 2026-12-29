import {locationNumberQuestion,normalizeLocationNumberPrefix,spokenDigits} from "./voice-location-numbers.ts";
import {preferredVoiceTime} from "./voice-schedule.ts";
import {normalizeVoiceSpeech,hvacQuoteRequest,explicitVoiceService,explicitCarpetAreaCount,unsupportedVoiceScope,quoteForVoiceState,money, needsStainNotice, STAIN_NOTICE, type VoiceCallState,type VoiceService} from "./voice-agent.ts";
const labels:Record<VoiceService,string>={carpet:"carpet cleaning",duct:"air duct cleaning",dryer:"dryer vent cleaning",upholstery:"upholstery cleaning",move:"move-in/move-out cleaning",hvac:"HVAC service",rug:"area rug cleaning",mattress:"mattress cleaning",tile:"tile and grout cleaning",hard_floor:"hard floor cleaning",luxury_furniture:"specialty furniture cleaning",pet_odor:"pet odor treatment",mold:"mold treatment",water_extraction:"water extraction",restoration:"restoration",commercial:"commercial cleaning",combo:"carpet and air ducts",treatment:"specialty treatment"};
export function cartLabel(items:VoiceService[]):string{return items.map(x=>labels[x]).join(", ");}
export function cartItems(state:VoiceCallState):VoiceService[]{
 if(state.cartServices)return [...state.cartServices];
 if(state.service==="combo")return ["carpet","duct"];
 if(state.promotionCode==="FIVEDRY229")return ["carpet","dryer"];
 if(state.promotionCode==="DUCTDRY525")return ["duct","dryer"];
 return state.service?[state.service]:[];
}
export function spokenCartServices(utterance:string):VoiceService[]{
 const text=normalizeVoiceSpeech(utterance).toLowerCase();
 const matches:VoiceService[]=[];
 const add=(service:VoiceService,pattern:RegExp)=>{if(pattern.test(text))matches.push(service);};
 add("carpet",/\b(?:carpets?|carpet cleaning|(?:five|5|three|3|four|4) (?:rooms?|bedrooms?))\b/);
 add("duct",/\b(?:air ducts?|duct cleaning|air duct cleaning)\b/);
 add("dryer",/\bdryer vent\b/);
 add("rug",/\b(?:area rugs?|rugs?)\b/);
 add("mattress",/\bmattress(?:es)?\b/);
 add("tile",/\b(?:tile|grout)\b/);
 add("hard_floor",/\b(?:hardwood|hard floors?|laminate|vinyl|lvp)\b/);
 add("luxury_furniture",/\b(?:luxury|designer|specialty fabric)\b/);
 if(!matches.includes("luxury_furniture"))add("upholstery",/\b(?:upholstery|couch|sofa|furniture|loveseat|recliner)\b/);
 add("move",/\b(?:move[ -]?(?:in|out)|turnover)\b/);
 add("pet_odor",/\b(?:pet odor|pet urine|pet treatment|enzyme|odor remediation|odor removal)\b/);
 add("mold",/\b(?:mold|mould)\b/);
 add("water_extraction",/\b(?:flood|water damage|water extraction|wet vac)\b/);
 add("restoration",/\b(?:restoration|restore)\b/);
 if(matches.includes("restoration") && /\bcarpet restoration\b/.test(text) && !/\bcarpet cleaning\b/.test(text)){const i=matches.indexOf("carpet");if(i>=0)matches.splice(i,1);}
 add("treatment",/\b(?:antimicrobial|heavy.soil|sanitizer)\b/);
 if(matches.includes("duct")){const i=matches.indexOf("treatment");if(i>=0 && /\bsanitizer\b/.test(text)) matches.splice(i,1);}
 if(hvacQuoteRequest(text))matches.push("hvac");
 if(!matches.length){const one=explicitVoiceService(text);if(one && one!=="combo") matches.push(one);}
 return [...new Set(matches)];
}
/** A plausible acoustic substitution is not itself consent to add a paid service. */
export function possibleDryerVent(utterance:string):boolean{
 const words=normalizeVoiceSpeech(utterance).toLowerCase();
 if(/\b(?:dryer vent|dryer lint|lint vent)\b/.test(words)||/\b(?:no|not|without|remove|repair|parts|replace)\b/.test(words))return false;
 return /\b(?:dry|drive)\s+vent(?:s)?\s+(?:cleaner|cleaning|clean)\b/.test(words) || /\b(?:dryer|drier|driver|dry er)\s+(?:(?:back|bank|bag|bend|bet|bat|vented|went|van|vane|event|bent)\s+)?(?:cleaner|cleaning|clean)\b/.test(words)
   || /\b(?:dryer|drier|driver|dry er)\s+(?:back|bank|bag|bend|bet|bat|went|van|vane|bent)\b/.test(words);
}
export function unfinishedCartIntent(utterance:string):boolean{
 return /^(?:also|and|plus|add|include|also add|one more|something else|yes,? (?:also|add|one more))[.! ]*$/i.test(utterance.trim());
}
export type CartEdit={items:VoiceService[];uncertain:boolean;removed:boolean}|null;
export function editVoiceCart(state:VoiceCallState,utterance:string):CartEdit{
 const text=normalizeVoiceSpeech(utterance).toLowerCase();
 const items=cartItems(state), picked=spokenCartServices(text);
 if(cartDone(text))return null;
 if(items.length && /\b(?:add|also|include|remove|replace)\b/.test(text) && !picked.length)return null;
 const remove=/\b(?:remove|skip|drop|take off|without|no|not)\b/.test(text)&&picked.length>0;
 const add=/\b(?:add|also|plus|with|along with|included?|and)\b/.test(text)&&picked.length>0;
 const replace=/\b(?:instead|replace|change to|switch to|actually only)\b/.test(text)&&picked.length>0;
 if(/\b(?:or|compare|versus|difference)\b/.test(text) && picked.length>1)return {items:[...new Set([...items,...picked])],uncertain:true,removed:false};
 if(remove && (add||replace) && picked.length>1)return {items:[...new Set([...items,...picked])],uncertain:true,removed:false};
 if(remove){if(!items.length||!picked.some(x=>items.includes(x)))return null;return {items:items.filter(x=>!picked.includes(x)),uncertain:false,removed:true};}
 if(replace)return {items:picked,uncertain:unsupportedVoiceScope(text),removed:false};
 // Bare service names spoken after another item are additions, not replacements.
 if(items.length && picked.some(x=>!items.includes(x)) && /\b(?:dryer vent|air duct|carpet cleaning|upholstery|mattress|area rug|tile|grout|hard floor|move[ -]?(?:in|out)|hvac|pet odor)\b/.test(text))return {items:[...new Set([...items,...picked])],uncertain:unsupportedVoiceScope(text),removed:false};
 if((add && items.length)||picked.length>1||state.cartReviewPending&&picked.length) return {items:[...new Set([...items,...picked])],uncertain:unsupportedVoiceScope(text),removed:false};
 return null;
}
export function setVoiceCart(state:VoiceCallState,edit:NonNullable<CartEdit>,utterance:string):VoiceCallState{
 const items=[...new Set(edit.items)], unchanged=items.join("|")===cartItems(state).join("|");
 const carpet=items.includes("carpet"), duct=items.includes("duct"), dryer=items.includes("dryer");
 const supported=items.length===1&&["carpet","duct","dryer"].includes(items[0])||items.length===2&&dryer&&(carpet||duct);
 const primary=carpet?"carpet":duct?"duct":items[0]||null;
 const n=explicitCarpetAreaCount(utterance);
 const masterMention=/\bmaster (?:bed)?room\b/i.test(utterance);
 const bedroomMatch=/\b(?:bedrooms?|master bedroom)\b/i.test(utterance);
 const bedroomCount=carpet && masterMention && bedroomMatch && n? n : carpet?state.bedroomCount:undefined;
 const masterSizePending=Boolean(carpet && (state.masterSizePending || masterMention && bedroomCount));
 const areas=carpet?(masterSizePending?null:n||state.carpetAreas):null;
 const retainedDeep=carpet&&["FIVEDEEP","FIVEPET"].includes(state.requestedFiveRoomOffer||"")?state.requestedFiveRoomOffer as "FIVEDEEP"|"FIVEPET":null;
 const combo=items.length===2&&dryer;
 const promo=retainedDeep?(items.length===1&&areas&&areas<=5?retainedDeep:null):combo&&carpet?(areas&&areas<=5?"FIVEDRY229":null):combo&&duct?"DUCTDRY525":items.length===1&&!unchanged?primary==="dryer"?"DRYER175":primary==="carpet"&&areas?(areas<=3?"CARPET119":areas<=5?"FIVESTEAM":areas<=10?"CARPET350":null):null:unchanged?state.promotionCode:null;
 const uncertain=edit.uncertain||Boolean(state.cartUncertain);
 return {...state,turn:state.turn+1,updatedAt:new Date().toISOString(),service:primary,carpetTreatmentRequested:carpet?state.carpetTreatmentRequested:undefined,cartServices:items,dryerPlacement:dryer?(items.length>1?"addon":items.length===1?"standalone":undefined):undefined,cartReviewPending:true,cartReviewed:false,bookingIntentConfirmed:false,cartUncertain:uncertain,quoteOnly:!supported||uncertain||Boolean(retainedDeep&&items.length>1),carpetAreas:areas,masterSizePending,bedroomCount,promotionCode:promo,requestedFiveRoomOffer:retainedDeep||(combo&&carpet?"FIVEDRY229":null),unverifiedDryerBundle:false,petTreatment:items.includes("pet_odor")?true:state.petTreatment===false?false:null,fixedScopeConfirmed:false,confirmed:false,emptyTurns:0};
}
/** An early planning quote is safe only for the known catalog scope. It
 * never authorizes a payment or confirms that access/crew are available. */
export function cartPlanningTotal(state:VoiceCallState):string|null{
 const quote=quoteForVoiceState({...state,cartReviewPending:false,contactReviewPending:false});
 if(!quote || !state.service || state.petTreatment===true || (state.service==="dryer"&&!state.dryerPlacement) ||
    (state.service==="carpet"&&!state.carpetAreas))return null;
 const conditional=state.service==="carpet"?"For the stated standard carpeted areas"+(state.petTreatment===null?", before optional treatments":""):"For this defined scope";
 return conditional+", your planning total is "+money(quote.totalCents)+", including one environmental fee, with a 20 percent deposit of "+money(quote.depositCents)+".";
}
export function cartReviewQuestion(state:VoiceCallState):string{
 const items=cartItems(state),price=cartPlanningTotal(state);
 const variant=state.carpetTreatmentRequested==="deep"?" Deep cleaning with shampoo requested.":state.carpetTreatmentRequested==="deep_pet"?" Deep cleaning with pet enzyme treatment requested.":state.carpetTreatmentRequested==="pet_review"?" Pet enzyme treatment assessment requested.":"";
 return items.length ? `I have ${cartLabel(items)} in one service request.${variant}${price?" "+price:""}${state.quoteOnly&&items.includes("pet_odor")?" Pet enzyme treatment depends on affected scope and home size, so the office will itemize the combined request before asking for any deposit.":""}${items.includes("dryer")&&items.length>1?" Dryer vent cleaning is an add-on to this visit. Repairs and parts are not included in either cleaning rate. Roof or unusual access needs a separate office quote.":""}${needsStainNotice(items)?" "+STAIN_NOTICE:""} Would you like to add or remove anything? Say done to continue.` : "Your service list is empty. What service would you like to add?";
}
export function cartProceed(utterance:string):boolean{return /^(?:please )?(?:request|choose|select|pick|schedule|book|set|give me|let['’]s (?:choose|schedule|book)) (?:my |a |the |preferred )?(?:appointment|appointment time|date|time|booking|service)(?: time)?[.! ]*$/i.test(utterance.trim());}
export function cartDone(utterance:string):boolean{return /^(?:no[,. ]*(?:(?:thanks|thank you|nothing else|that['’]s (?:all|it)|that is (?:all|it)|no more|more|nothing|more (?:services|to add)|i['’]m done))?|nothing (?:else|more)(?: to add)?|that['’]s (?:all|it)|that is (?:all|it|correct)|all done|i['’]m done|done|complete|no more(?: services| to add)?)[.! ]*$/i.test(utterance.trim());}


export function callbackLastFour(caller:string):string|null{
 const digits=caller.replace(/\D/g,"");return digits.length>=10?digits.slice(-4):null;
}
export function contactReviewQuestion(state:VoiceCallState):string|null{
 if(!state.zip)return "What is the five-digit ZIP code for the service address?";
 const check=locationNumberQuestion(state);if(check)return check;
 if(!state.city)return "What city is the service address in? I have ZIP "+spokenDigits(state.zip||"")+".";
 if((state.sameDayRequested||state.existingAppointmentRequested)&&!state.address)return "What street address is the service appointment at?";
 if((state.sameDayRequested||state.existingAppointmentRequested)&&!state.requestedWindow&&!state.preferredTimeText)return "What specific time would you prefer? The office must verify the route.";
 if(!state.callbackConfirmed && !state.callbackDifferent){
   const last=callbackLastFour(state.callerPhone);
   return last?"Is the number you are calling from, ending in "+last.split("").join(" ")+", the best callback number?":"May the office use your current caller number to reach you?";
 }
 if(state.callbackDifferent && !state.callbackPhone)return "Please say the best ten-digit callback number, including the area code.";
 if(!state.sourceAsked)return "One optional question: how did you hear about DCA? You can say skip.";
 return null;
}
/** Only caller-supplied fields; never derive a city or address from a ZIP. */
export function stateOnlyLocation(text:string):boolean{
 return /^(?:state is |in )?(?:g\.?\s*a\.?|georgia)[.! ]*$/i.test(text.trim());
}
export function captureSpokenLocation(state:VoiceCallState,utterance:string):{state:VoiceCallState;ack:string}|null{
 const text=utterance.trim();
 const questionStart=text.search(/(?:[,.;]\s*|\s+)(?:how much|how (?:do|does|would)|what(?:'s| is| are| does)|can you|do you)\b/i);
 const prefix=normalizeLocationNumberPrefix((questionStart>=0?text.slice(0,questionStart):text).trim().replace(/[.!]$/,""));
 const street=prefix.match(/^(?:(?:my |the )?address (?:is )?|it's |it is )?(\d{1,6}(?:-?[A-Za-z])?\s+[a-z0-9][a-z0-9 .'-]{1,100}\s+(?:street|st|road|rd|drive|dr|avenue|ave|lane|ln|court|ct|way|boulevard|blvd|circle|cir|place|pl|parkway|pkwy|terrace|ter|trail|trl)(?:\s+(?:north|south|east|west|n\.?e\.?|n\.?w\.?|s\.?e\.?|s\.?w\.?))?(?:\s+(?:apt|apartment|unit|suite|#)\s*[a-z0-9-]+)?)(?:[,. ]+)?$/i);
 let zip:string|undefined,address:string|undefined,city:string|undefined;
 if(!state.address&&street)address=street[1].trim().slice(0,160);
 // A five-digit house number is not necessarily a ZIP; accept a standalone
 // ZIP or the explicitly separated prefix of a compound FAQ.
 const zipCapture=prefix.match(/^(?:(?:my |the )?zip(?: code)? (?:is )?)?(\d{5})(?:-\d{4})?[, .]*$/i);
 if(!state.zip&&!street&&zipCapture)zip=zipCapture[1];
 if(!state.city&&!street&&!zipCapture&&!stateOnlyLocation(prefix)){
  const cityZip=prefix.match(/^([a-z][a-z .'-]{1,60}?)[, ]+(?:GA|Georgia)[, ]*(\d{5})(?:-\d{4})?$/i);
  const cityWithState=prefix.replace(/[, ]+(?:GA|Georgia)[.! ]*$/i,"");
  const name=(cityZip?cityZip[1]:cityWithState).replace(/^(?:city is|my city is|it's|it is|i'm in|in)\s+/i,"").trim();
  if((state.contactReviewPending||cityZip)&&state.zip&&/^[a-z][a-z .'-]{1,60}$/i.test(name)&&name.split(/\s+/).length<=5&&!/\b(?:yes|no|correct|skip|don't|know|unsure|unknown|what|how|can|please|address|zip|cleaning|carpet|service|appointment|state)\b/i.test(name)&&!stateOnlyLocation(name)&&name.length>2){
   city=name;
  }else if(cityZip&&!state.zip&&!stateOnlyLocation(name)&&name.length>2&&/^[a-z][a-z .'-]{1,60}$/i.test(name)&&name.split(/\s+/).length<=5&&!/\b(?:yes|no|correct|skip|don't|know|unsure|unknown|what|how|can|please|address|zip|cleaning|carpet|service|appointment|state)\b/i.test(name)){city=name;zip=cityZip[2];}
  if(cityZip&&state.zip&&cityZip[2]!==state.zip)return null;
 }
 if(!zip&&!address&&!city)return null;
 const ack=[zip?"I noted the ZIP code.":null,address?"I have noted your street address.":null,city?"I have noted "+city+" as your service city.":null].filter(Boolean).join(" ");
 return {state:{...state,...(zip?{zip,zipConfirmed:false}:{}),...(address?{address,streetAddressCaptured:true,streetNumberConfirmed:false}:{}),...(city?{city}:{}),turn:state.turn+1,updatedAt:new Date().toISOString(),emptyTurns:0,confirmed:false,scheduleCheckedKey:undefined},ack};
}
export function applyContactReview(state:VoiceCallState,utterance:string):VoiceCallState|null{
 const text=utterance.trim();let next={...state,turn:state.turn+1,updatedAt:new Date().toISOString(),emptyTurns:0,confirmed:false};
 if(locationNumberQuestion(state))return null;
 if(!state.zip||!state.city||((state.sameDayRequested||state.existingAppointmentRequested)&&!state.address)){
   const location=captureSpokenLocation({...state,contactReviewPending:true},text);
   if(location)return {...location.state,contactReviewPending:state.contactReviewPending};
   return null;
 }
 if((state.sameDayRequested||state.existingAppointmentRequested)&&!state.requestedWindow&&!state.preferredTimeText){const time=preferredVoiceTime(text);if(!time)return null;next.preferredTimeText=time.preference||undefined;next.requestedWindow=time.window;return next;}
 if(!state.callbackConfirmed && !state.callbackDifferent){
  if(/^(?:yes|yeah|yep|correct|that's right|that is right|same number|yes,? (?:that is|that's) (?:right|correct)|yes,? same number)[.! ]*$/i.test(text)){next.callbackConfirmed=true;return next;}
  if(/^(?:no|different|not this number|not the same)[.! ]*$/i.test(text)){next.callbackDifferent=true;return next;}
  return null;
 }
 if(state.callbackDifferent && !state.callbackPhone){
  const digits=text.replace(/\D/g,"");if(!/^(?:1)?[2-9]\d{9}$/.test(digits))return null;
  next.callbackPhone="+1"+digits.slice(-10);next.quoteOnly=true;return next;
 }
 if(!state.sourceAsked){
  next.sourceAsked=true;
  const options:[RegExp,string][]=[[/\bgoogle maps\b/i,"Google Maps"],[/\bgoogle\b/i,"Google"],[/\bfacebook\b/i,"Facebook"],[/\binstagram\b/i,"Instagram"],[/\b(?:bbb|better business bureau)\b/i,"BBB"],[/\b(?:chat[ -]?g[ .-]?p[ .-]?t|chat gpt)\b/i,"ChatGPT"],[/\b(?:friend|family|referral|recommend)\b/i,"Referral"],[/\bwebsite\b/i,"Website"],[/\b(?:leadlove|ceohero)\b/i,"LeadLove / CEOHero"],[/\bnextdoor\b/i,"Nextdoor"],[/\b(?:repeat customer|previous customer|used you before)\b/i,"Returning customer"]];
  const matched=options.find(([pattern])=>pattern.test(text));
  if(matched)next.reportedSource=matched[1];
  else if(!/^(?:skip|no|don't know|unknown|not sure|prefer not to say)[.! ]*$/i.test(text))next.reportedSource="Other (caller reported)";
  return next;
 }
 return null;
}
