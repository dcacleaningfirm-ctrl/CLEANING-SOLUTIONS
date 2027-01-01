import {locationNumberQuestion,spokenDigits,spokenStreet} from "./voice-location-numbers.ts";
import { preferredVoiceTime, legacyWindowMinute, minuteLabel, windowForMinute } from "./voice-schedule.ts";
import { PROMOTIONS, promotionByCode, type Promotion } from "./promotions.ts";

export const DCA_BUSINESS_NUMBER = "+14704853123";
export const SHACOLE_NUMBER = "+14047033704";
export const JAMES_COMMERCIAL_NUMBER = "+14047162720";
export const ENVMT_CENTS = 2500;
export const PET_TREATMENT_CENTS = 6500;
export const DEPOSIT_PERCENT = 20;

export type VoiceService = "carpet" | "duct" | "dryer" | "upholstery" | "move" | "hvac" | "rug" | "mattress" | "tile" | "hard_floor" | "luxury_furniture" | "pet_odor" | "mold" | "water_extraction" | "restoration" | "commercial" | "combo" | "treatment";
export type ArrivalWindow = "morning" | "afternoon" | "late_afternoon";

export interface VoiceCallState {
  callSid: string;
  callerPhone: string;
  turn: number;
  startedAt: string;
  updatedAt: string;
  customerName: string | null;
  service: VoiceService | null;
  promotionCode: string | null;
  requestedFiveRoomOffer?: "FIVESTEAM" | "FIVEDRY229" | "FIVEDEEP" | "FIVEPET" | null;
  carpetAdvice?: import("./voice-carpet-advice.ts").CarpetAdviceState;
  carpetTreatmentRequested?: import("./voice-carpet-advice.ts").CarpetAdviceChoice;
  unverifiedDryerBundle?: boolean;
  carpetAreas: number | null;
  dryerPlacement?: "standalone"|"addon";
  masterSizePending?: boolean;
  bedroomCount?: number;
  fixedScopeConfirmed?: boolean;
  quoteOnly?: boolean;
  estimateOnly?: boolean;
  estimateScope?: string;
  estimateScopeCollected?: boolean;
  bookingIntentConfirmed?: boolean;
  bookingIntentUnclear?: number;
  cartServices?: VoiceService[];
  cartReviewPending?: boolean;
  cartUncertain?: boolean;
  cartReviewed?: boolean;
  faqTurns?: number;
  conversationAttempts?: number;
  awaitingCartItem?: boolean;
  pendingDryerClarification?: boolean;
  contactReviewPending?: boolean;
  city?: string;
  callbackConfirmed?: boolean;
  callbackDifferent?: boolean;
  callbackPhone?: string;
  sourceAsked?: boolean;
  reportedSource?: string;
  petTreatment: boolean | null;
  zip: string | null;
  zipConfirmed?: boolean;
  address: string | null;
  streetAddressCaptured?: boolean;
  streetNumberConfirmed?: boolean;
  requestedDate: string | null;
  requestedWindow: ArrivalWindow | null;
  preferredTimeText?: string;
  requestedMinute?: number;
  scheduleCheckedKey?: string;
  existingAppointmentRequested?: boolean;
  sameDayRequested?: boolean;
  confirmed: boolean;
  emptyTurns: number;
  pendingJobId: number | null;
  pendingDepositCents: number | null;
  depositChecks: number;
}

export interface VoiceTurnPatch {
  customerName?: string | null;
  service?: VoiceService | null;
  promotionCode?: string | null;
  carpetAreas?: number | null;
  petTreatment?: boolean | null;
  zip?: string | null;
  address?: string | null;
  requestedDate?: string | null;
  requestedWindow?: ArrivalWindow | null;
  confirmed?: boolean | null;
  wantsHuman?: boolean | null;
  wantsCommercial?: boolean | null;
  wantsToEnd?: boolean | null;
}

const SPOKEN_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12
};

export function explicitCarpetAreaCount(value:string):number|null{
 const match=value.match(/\b([1-9]|[1-3]\d|40|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:standard\s+)?(?:rooms?|areas?|bedrooms?)\b/i);
 return match?(Number(match[1])||SPOKEN_NUMBERS[match[1].toLowerCase()]||null):null;
}
function spokenCount(value: string): number | null {
  const digit = value.match(/\b([1-9]|[1-3]\d|40)\b/);
  if (digit) return Number(digit[1]);
  for (const [word, count] of Object.entries(SPOKEN_NUMBERS)) {
    if (new RegExp(`\\b${word}\\b`, "i").test(value)) return count;
  }
  return null;
}

function fallbackDate(value: string, today: string): string | null {
  const base = new Date(`${today}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) return null;
  const lower = value.toLowerCase();
  if (/\b(?:today|same[ -]day)\b/.test(lower)) return today;
  if (/\btomorrow\b/.test(lower)) {
    base.setUTCDate(base.getUTCDate() + 1);
    return base.toISOString().slice(0, 10);
  }

  const iso = value.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  const us = value.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](20\d{2}))?\b/);
  let parsed: Date | null = null;
  if (iso) parsed = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12));
  else if (us) parsed = new Date(Date.UTC(Number(us[3] || base.getUTCFullYear()), Number(us[1]) - 1, Number(us[2]), 12));
  else {
    const monthDate = Date.parse(`${value.replace(/(\d+)(st|nd|rd|th)\b/gi, "$1")} ${base.getUTCFullYear()} 12:00 UTC`);
    if (!Number.isNaN(monthDate)) parsed = new Date(monthDate);
  }
  if (!parsed || Number.isNaN(parsed.getTime())) return null;
  if (parsed < base) parsed.setUTCFullYear(parsed.getUTCFullYear() + 1);
  return parsed.toISOString().slice(0, 10);
}

/** Normalize common speech-recognition renderings rather than inventing a service. */
export function normalizeVoiceSpeech(utterance:string):string {
  return utterance.replace(/\b(?:dry|drive)[ -]+event(?:s)?(?:\s+(?:cleaner|cleaning))?\b/gi,"dryer vent cleaning").replace(/\b(?:drier|dry[ -]?er|driver|drying|clothes dryer)\s*[- ]?\s*(?:vents?|events?|ducts?)\b/gi,"dryer vent")
    .replace(/\bdryervents?\b/gi,"dryer vent")
    .replace(/\b(?:h\s*[-. ]\s*v\s*[-. ]\s*a\s*[-. ]\s*c|h vac)\b/gi,"HVAC");
}
export function hvacQuoteRequest(utterance:string):boolean {
  const words=normalizeVoiceSpeech(utterance);
  return /^\s*(?:maintenance|hvac|a\/c|air conditioning)\s*[.!]?\s*$/i.test(words) || /\b(?:tune[ -]?ups?|preventive maintenance|system maintenance|hvac maintenance|ac maintenance|a\/c maintenance|air condition(?:er|ing) maintenance|refrigerant|coolant|recharge)\b/i.test(words) ||
    /\b(?:hvac|a\/c|air conditioner|air conditioning|heating system|furnace|heat pump)\b.*\b(?:repair|maintenance|service|not working)\b/i.test(words);
}
export function explicitVoiceService(utterance:string):VoiceService|null {
  const words=normalizeVoiceSpeech(utterance).toLowerCase();
  if (/\b(?:no|not|without|instead|or|compare|difference)\b/.test(words)) return null;
  if (hvacQuoteRequest(words)) return "hvac";
  if (/\b(?:water damage|water extraction|flood(?:ed|ing)?|wet vac|water removal)\b/.test(words)) return "water_extraction";
  if (/\b(?:mold|mould|mildew remediation)\b/.test(words)) return "mold";
  if (/\b(?:restoration|restore|carpet repair)\b/.test(words)) return "restoration";
  if (/\b(?:luxury|designer|specialty fabric|silk furniture)\b/.test(words)) return "luxury_furniture";
  if (/\b(?:mattress(?:es)?|bed cleaning)\b/.test(words)) return "mattress";
  if (/\b(?:tile|grout)\b/.test(words)) return "tile";
  if (/\b(?:hard[ -]?floors?|hardwood|laminate|vinyl|lvp|wood floor)\b/.test(words)) return "hard_floor";
  if (/\b(?:rug|rugs)\b/.test(words)) return "rug";
  if (/\b(?:pet urine|pet odor|pet treatment|enzyme|odor removal|odor remediation|deodorizer)\b/.test(words) && !/\b(?:carpet|rooms?)\b/.test(words)) return "pet_odor";
  if (/\b(?:sanitizer|sanitizing|antimicrobial|heavy.soil)\b/.test(words) && !/\b(?:ducts?|carpet|rooms?)\b/.test(words)) return "treatment";
  if (/\b(?:carpet|rooms?)\b/.test(words) && /\b(?:air ducts?|ducts?)\b/.test(words)) return "combo";
  if (/\b(?:carpet|rug|rooms?)\b/.test(words)) return "carpet";
  if (/\b(?:air ducts?|ducts?)\b/.test(words)) return "duct";
  if (/\bdryer vent\b|\b(?:dryer lint|lint vent)\b/.test(words)) return "dryer";
  if (/\b(?:upholstery|couch|sofa|furniture|chair)\b/.test(words)) return "upholstery";
  if (/\b(?:move[ -]?(?:in|out)|moving|turnover)\b/.test(words)) return "move";
  return null;
}

const QUOTE_ONLY_LABELS:Partial<Record<VoiceService,string>>={
  upholstery:"upholstery cleaning", move:"move-in, move-out or vacant-unit turnover cleaning", hvac:"HVAC repair, tune-ups, maintenance and refrigerant service",
  rug:"area rug cleaning", mattress:"mattress cleaning", tile:"tile and grout cleaning", hard_floor:"hard floor cleaning",
  luxury_furniture:"luxury or specialty furniture cleaning", pet_odor:"pet stain and odor treatment", mold:"mold remediation or treatment",
  water_extraction:"water damage cleanup and extraction", restoration:"restoration", commercial:"commercial and property-management cleaning",
  combo:"combined carpet and air duct cleaning", treatment:"specialty cleaning treatments"
};
export function quoteOnlyService(service:VoiceService|null):boolean{return Boolean(service && QUOTE_ONLY_LABELS[service]);}
export function quoteOnlyServiceMessage(service:VoiceService):string{
  return `I can help with your request for ${QUOTE_ONLY_LABELS[service]||"specialty cleaning"}. The DCA office will review the scope, service availability and price. I will connect you now.`;
}
/** A promotion explicitly named by code or unambiguous package label; no model-selected price. */
export function namedVoicePromotion(utterance:string):Promotion|null{
  const words=normalizeVoiceSpeech(utterance).toLowerCase();
  if(/\b(?:or|versus|compare|difference|not|without|no)\b/.test(words) || unsupportedVoiceScope(utterance))return null;
  const explicit=PROMOTIONS.filter(p=>new RegExp("\\b"+p.code.toLowerCase().replace(/([a-z])([0-9])/g,"$1\\s*$2")+"\\b").test(words));
  if(explicit.length===1)return explicit[0];
  if(explicit.length>1)return null;
  const patterns:[RegExp,string][]=[
    [/\b(?:five|5)[ -]+(?:rooms?|areas?)\b.*\bdeep\b.*\b(?:pet|enzyme)\b/,"FIVEPET"],
    [/\b(?:five|5)[ -]+(?:rooms?|areas?)\b.*\bdeep\b/,"FIVEDEEP"],
    [/\b(?:sofa|couch)\b.*\bloveseat\b.*\bchair\b/,"UPHOLSTERY199"],
    [/\bessential clean\b/,"MOVE249"],[/\bcomplete turnover\b/,"MOVE599"],
    [/\b(?:vacant|turnover)\b.*\bdeep clean\b/,"MOVE399"],
    [/\b(?:monday[ -]+wednesday|monday through wednesday)\b.*\b(?:air ducts?|vents?)\b/,"VENTS199"],
    [/\bwhole[ -]system air duct cleaning\b/,"DUCT299"],
    [/\bcarpet\b.*\b(?:air ducts?|ducts?)\b.*\bcombo\b/,"COMBO498"]
  ];
  const hit=patterns.find(([pattern])=>pattern.test(words));
  return hit ? promotionByCode(hit[1]):null;
}
export function residentialMoveReference(utterance:string):string|null {
  const words=utterance.toLowerCase();
  if(/\b(?:vacant|turnover|or|versus|compare|no|not)\b/.test(words) || !/\b(?:move[ -]?(?:in|out)|moving)\b/.test(words))return null;
  if(/\bbasic\b.*\brefresh\b/.test(words))return "The residential Basic Refresh lists $199.99 before the $25 environmental fee, or $224.99 for the covered scope. It includes surfaces, kitchen and bathroom cleaning, floors, dusting and high-touch sanitation.";
  if(/\b(?:residential|home)\b.*\bdeep clean\b/.test(words))return "The residential Deep Clean lists $549.99 before the $25 environmental fee, or $574.99 for the covered scope. It includes the basic cleaning, three carpet areas, one vent-only HVAC system up to ten vents; furnace cleaning is extra.";
  if(/\bcomplete home\b/.test(words))return "The residential Complete Home package lists $899.99 before the $25 environmental fee, or $924.99 for the covered scope. It includes five carpet areas and two HVAC systems up to ten vents each with furnace cleaning, but not repairs or mold treatment.";
  return null;
}
export function officePromoMessage(promotion:Promotion):string{
  return `${promotion.name} is a published offer. ${promotion.summary} The planning total for exactly that covered scope is ${money(Math.round(promotion.price*100)+ENVMT_CENTS)}, including the environmental fee. It cannot be combined with another offer. The DCA office will verify eligibility, scope and availability before booking. I will connect you now.`;
}
export function voicePatchHasSignal(patch:VoiceTurnPatch):boolean {return Object.entries(patch).some(([key,value])=>value!==null && value!==undefined && value!=="" && (typeof value!=="boolean" || value || key==="petTreatment"));}
export function promotionService(promotion:Promotion):VoiceService{return promotion.kind==="combo"?"combo":promotion.kind;}

export function voiceMenuDigit(digit:string):VoiceService|"office"|null {
  return ({"0":"office","1":"carpet","2":"duct","3":"dryer","4":"upholstery","5":"move","6":"hvac"} as const)[digit as "0"|"1"|"2"|"3"|"4"|"5"|"6"] || null;
}
export function explicitServiceChange(state:VoiceCallState,utterance:string):VoiceService|null {
  if(!state.service) return explicitVoiceService(utterance);
  const text=normalizeVoiceSpeech(utterance);
  if(!/\b(?:dryer vent|air duct cleaning|carpet cleaning|upholstery cleaning|move[ -]?(?:in|out)|hvac tune[ -]?up|hvac maintenance)\b/i.test(text))return null;
  const service=explicitVoiceService(text);
  if(service==="dryer" && (state.service==="carpet" || state.service==="duct") && /\b(?:with|plus|add|including|and)\s+(?:a |the |one )?dryer vent\b/i.test(text)) return null;
  return service && service!==state.service ? service : null;
}

/**
 * Keeps the guided booking interview usable during a temporary AI/API outage.
 * This intentionally handles only the answer expected at the current step.
 */
export const DRYER_PLACEMENT_PROMPT="Is dryer vent cleaning your only service, or are you adding it to another cleaning? Standalone cleaning is 175 dollars plus the 25 dollar environmental fee, 200 dollars total with a 40 dollar deposit. The regular add-on is 60 dollars with a qualifying cleaning service, with no second environmental fee. Repairs and parts are not included in either cleaning rate. Both rates cover standard accessible vents; roof or unusual access requires an office quote. Published bundles have their own price and cannot be stacked.";
export function dryerPlacementChoice(utterance:string):"standalone"|"addon"|null{
 const words=normalizeVoiceSpeech(utterance).toLowerCase();
 const alone=/\b(?:stand[ -]?alone|only dryer|dryer vent only|just (?:the )?dryer|by itself|on its own|only service|just that|only that)\b/.test(words);
 const add=/\b(?:add[ -]?on|add(?:ing)? (?:it )?to|with another|along with|same appointment|same visit)\b/.test(words);
 if(alone===add || /\b(?:or|not sure|compare)\b/.test(words))return null;
 return alone?"standalone":"addon";
}
export function masterAreaAnswer(state:VoiceCallState,utterance:string):number|null{
 if(!state.masterSizePending || !state.bedroomCount)return null;
 const t=utterance.toLowerCase();
 if(/\b(?:not sure|don't know|unsure|or)\b/.test(t))return null;
 if(/\b(?:large|oversized|two areas?|over 250|bigger|big)\b/.test(t)) return state.bedroomCount+1;
 if(/\b(?:standard|normal|one area|small|under 250|regular)\b/.test(t))return state.bedroomCount;
 return null;
}
export function spokenCallerName(state:VoiceCallState,utterance:string):string|null {
 const text=utterance.trim();
 const marked=/^(?:my name is|this is|i am|i'm)\s+/i.test(text);
 if(!marked && (!state.service||state.customerName))return null;
 const name=text.replace(/^(?:my name is|this is|i am|i'm)\s+/i,"").trim().replace(/[.!]$/,"");
 if(explicitVoiceService(name) || /\b(?:clean|cleaner|cleaning|dryer|drier|vent|service|book|appointment|yes|no|hello|need|want|price|quote|today|tomorrow)\b/i.test(name))return null;
 return /^[a-z][a-z'-]+(?: [a-z][a-z'-]*| [a-z]\.){1,3}$/i.test(name)?name:null;
}
export function fallbackVoiceTurn(
  state: VoiceCallState,
  utterance: string,
  today: string
): VoiceTurnPatch {
  const raw = clean(normalizeVoiceSpeech(utterance), 240);
  const lower = raw.toLowerCase();
  if (!raw) return {};
  if (/\b(goodbye|hang up|never mind|cancel this call|no service)\b/.test(lower)) return { wantsToEnd: true };
  if (/\bcommercial\b|\bapartment (?:complex|community|property)\b|\bproperty manager\b|\bfacilit(?:y|ies)\b|\boffice building\b|\bchurch\b|\bhotel\b|\brestaurant\b|\bschool\b|\bwarehouse\b|\bretail store\b/.test(lower)) {
    return { wantsCommercial: true };
  }
  if (/\b(person|human|representative|manager|office|live support|shacole)\b/.test(lower)) return { wantsHuman: true };

  if ((!state.service || !state.customerName) && explicitVoiceService(raw)) return {service:explicitVoiceService(raw)};
  if (!state.customerName) {
    const name=spokenCallerName(state,raw);
    return name?{customerName:name}:{};
  }
  if (!state.service) {
    if (/\b(carpet|rug|room)\b/.test(lower)) return { service: "carpet" };
    if (/\b(?:air ducts?|ducts?|hvac)\b/.test(lower)) return { service: "duct" };
    if (/\bdryer[ -]+vent\b/.test(lower)) return { service: "dryer" };
    if (/\b(upholstery|couch|sofa|furniture|chair)\b/.test(lower)) return { service: "upholstery" };
    if (/\b(move[ -]?(?:in|out)|moving|turnover)\b/.test(lower)) return { service: "move" };
    return {};
  }
  if (state.masterSizePending) {const count=masterAreaAnswer(state,raw);return count?{carpetAreas:count}:{};}
  if (state.service === "carpet" && !state.carpetAreas) {
    const areas = spokenCount(lower);
    return areas ? { carpetAreas: areas } : {};
  }
  if ((state.service === "carpet" || state.service === "upholstery") && state.petTreatment === null) {
    if (/\b(no|nope|none|do not|don't|without)\b/.test(lower)) return { petTreatment: false };
    if (/\b(yes|yeah|yep|add|pet|enzyme|odor|smell)\b/.test(lower)) return { petTreatment: true };
    return {};
  }
  if (needsFixedScope(state) && !state.fixedScopeConfirmed) return {};
  if (!state.requestedDate) {
    const requestedDate = fallbackDate(raw, today);
    return requestedDate ? { requestedDate } : {};
  }
  if (!state.requestedWindow) {
    const time=preferredVoiceTime(raw);if(time?.window)return {requestedWindow:time.window};
    if (/\blate afternoon\b|\bevening\b/.test(lower)) return { requestedWindow: "late_afternoon" };
    if (/\bafternoon\b/.test(lower)) return { requestedWindow: "afternoon" };
    if (/\bmorning\b/.test(lower)) return { requestedWindow: "morning" };
    return {};
  }
  if (!state.zip) {
    const zip = raw.match(/\b\d{5}\b/)?.[0];
    return zip ? { zip } : {};
  }
  if (!state.address) {
    const address = raw.replace(/^(?:the address is|my address is|it is|it's)\s+/i, "").trim();
    return /\d/.test(address) && address.length >= 5 ? { address } : {};
  }
  if (/\b(yes|yeah|yep|correct|confirm|that's right|that is right)\b/.test(lower)) return { confirmed: true };
  return {};
}

export interface VoiceQuote {
  promotion: Promotion;
  items: Array<{
    kind: "service" | "addon" | "fee";
    label: string;
    detail: string | null;
    quantity: number;
    unitPriceCents: number;
    amountCents: number;
  }>;
  totalCents: number;
  depositCents: number;
}

export function newVoiceCall(callSid: string, callerPhone: string, now = new Date()): VoiceCallState {
  const stamp = now.toISOString();
  return {
    callSid: clean(callSid, 80),
    callerPhone: clean(callerPhone, 30),
    turn: 0,
    startedAt: stamp,
    updatedAt: stamp,
    customerName: null,
    service: null,
    promotionCode: null,
    carpetAreas: null,
    petTreatment: null,
    zip: null,
    address: null,
    requestedDate: null,
    requestedWindow: null,
    confirmed: false,
    emptyTurns: 0,
    pendingJobId: null,
    pendingDepositCents: null,
    depositChecks: 0
  };
}

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
}

function validDate(value: unknown): string | null {
  const raw = clean(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const at = new Date(`${raw}T12:00:00Z`);
  return Number.isNaN(at.getTime()) ? null : raw;
}

// Only preserve an offer evidenced by the actual transcript, not a model guess.
const DRYER_PROMOTION: Promotion = {code:"DRYER175",kind:"duct",name:"Standalone dryer vent cleaning",price:175,path:"/book",summary:"One standard safely accessible dryer vent. Repairs, parts and unusual access require a separate quote."};
function voicePromotion(code: unknown): Promotion | null {
  return code === "DRYER175" ? DRYER_PROMOTION : promotionByCode(code);
}
function needsFixedScope(state: VoiceCallState): boolean {
  return state.service === "duct" || state.service === "dryer" || state.promotionCode === "FIVEDRY229" || state.promotionCode==="FIVEDEEP" || state.promotionCode==="FIVEPET";
}
function affirmative(utterance:string): boolean { return finalVoiceConfirmation(utterance)||/^(?:one standard accessible system|one standard accessible vent)[.! ]*$/i.test(utterance.trim()); }
export function finalVoiceConfirmation(utterance:string):boolean{
 return /^(?:yes|yeah|yep|correct|confirm|confirmed|that is correct|that's correct|that is right|that's right|yes please|yes,? (?:that is|that's) (?:correct|right)|yes,? confirm)[.! ]*$/i.test(utterance.trim());
}
export function unsupportedVoiceScope(utterance:string): boolean {
  return /\b(?:repair(?:s|ing)?|recharge|refrigerant|coolant|mold|flood|water damage|roof|inaccessible|blocked access|heavy buildup|multiple|(?:two|three|four|five|[2-9]|\d{2,})\s+(?:hvac\s+)?(?:systems?|units?|dryer vents?))\b/i.test(utterance);
}
function spokenFixedOffer(utterance:string): "DUCT349"|"DUCTDRY525"|"DRYER175"|null {
  const words=normalizeVoiceSpeech(utterance).toLowerCase();
  if (/\b(?:or|versus|compare|difference|not|without|no)\b/.test(words)) return null;
  const duct=/\b(?:air ducts?|ducts?|duct349|ductdry525)\b/.test(words);
  const dryer=/\b(?:dryer[ -]+vent|ductdry525|dryer175)\b/.test(words);
  if (duct && dryer) return "DUCTDRY525";
  if (duct && /\b(?:saniti[sz](?:er|e|ation)|complete|duct349)\b/.test(words)) return "DUCT349";
  if (dryer && !duct && !/\b(?:carpet|rooms?|areas?)\b/.test(words)) return "DRYER175";
  return null;
}
export function fixedScopeAnswer(state:VoiceCallState,utterance:string): boolean {
  return needsFixedScope(state) && Boolean(state.promotionCode) && !state.fixedScopeConfirmed && affirmative(utterance);
}
function spokenFiveRoomOffer(value: string, service: VoiceService | null, areas: number | null) {
  const words = value.toLowerCase();
  const hasBundle = /\bfivedry229\b|\b(?:with|plus|and|including)\s+(?:(?:the|one|a)\s+)?dryer[\s-]+vent\b/.test(words);
  const steamOnly = /\bfivesteam\b|\bsteam(?: cleaning)? only\b|\b(?:without|no|skip|not)\s+(?:the\s+)?dryer[\s-]+vent\b/.test(words);
  if (hasBundle === steamOnly || /\b(?:or|difference|compare|versus)\b/.test(words)) return null;
  if (/\b(?:fivedry229|fivesteam)\b/.test(words) || (service === "carpet" && areas === 5) || /\b(?:five|5)[\s-]+(?:standard\s+)?(?:rooms?|areas?)\b/.test(words)) {
    return hasBundle ? "FIVEDRY229" : "FIVESTEAM";
  }
  return null;
}

export function applyVoicePatch(state: VoiceCallState, patch: VoiceTurnPatch, now = new Date(), utterance = ""): VoiceCallState {
  const next = { ...state, turn: state.turn + 1, updatedAt: now.toISOString(), emptyTurns: 0 };
  const name = clean(patch.customerName, 120);
  if (name) next.customerName = name;
  if ((["carpet", "duct", "dryer"].includes(String(patch.service)) || quoteOnlyService(patch.service || null))) {
    if (next.service !== patch.service) {next.promotionCode=null;next.carpetAreas=null;next.petTreatment=null;next.requestedFiveRoomOffer=null;next.unverifiedDryerBundle=false;next.fixedScopeConfirmed=false;}
    next.service = patch.service as VoiceService;
  }
  const code = clean(patch.promotionCode, 30).toUpperCase();
  if (code && voicePromotion(code) && !["DUCT349","DUCTDRY525","DRYER175","DUCT299","VENTS199"].includes(code)) next.promotionCode = code;
  const areas = Number(patch.carpetAreas);
  if (Number.isInteger(areas) && areas > 0 && areas <= 40) next.carpetAreas = areas;
  if(state.masterSizePending && masterAreaAnswer(state,utterance)===areas){next.masterSizePending=false;next.confirmed=false;}
  if (typeof patch.petTreatment === "boolean") next.petTreatment = patch.petTreatment;
  const zip = clean(patch.zip, 10).match(/\d{5}/)?.[0];
  if (zip) {if(zip!==state.zip)next.zipConfirmed=false;next.zip=zip;}
  const address = clean(patch.address, 240);
  if (address) {if(address!==state.address){next.streetAddressCaptured=false;next.streetNumberConfirmed=false;}next.address = address;}
  const date = validDate(patch.requestedDate);
  if (date) next.requestedDate = date;
  if (["morning", "afternoon", "late_afternoon"].includes(String(patch.requestedWindow))) {
    next.requestedWindow = patch.requestedWindow as ArrivalWindow;
    next.requestedMinute=legacyWindowMinute(next.requestedWindow);
  }
  if (patch.confirmed === true) next.confirmed = true;
  if(next.requestedDate && (!state.requestedWindow||patch.requestedWindow)){
    const preferred=preferredVoiceTime(utterance);
    if(preferred){
      next.preferredTimeText=preferred.preference||undefined;next.requestedWindow=preferred.window;
      const match=preferred.preference?.match(/^(\d{1,2})(?::(\d{2}))? ([AP]M)$/);
      next.requestedMinute=preferred.window&&match?(Number(match[1])%12+(match[3]==="PM"?12:0))*60+Number(match[2]||0):undefined;
    }
  }

  const requested = spokenFiveRoomOffer(normalizeVoiceSpeech(utterance), state.service === "carpet" ? state.service : next.service, next.carpetAreas);
  const lower = normalizeVoiceSpeech(utterance).toLowerCase();
  if (requested) next.unverifiedDryerBundle = false;
  else if (next.service === "carpet" && /\bdryer[\s-]+vent\b/.test(lower)) {
    next.unverifiedDryerBundle = !/\b(?:no|without|skip|not)\s+(?:the\s+)?dryer[\s-]+vent\b/.test(lower);
    if (!next.unverifiedDryerBundle && next.requestedFiveRoomOffer === "FIVEDRY229") next.requestedFiveRoomOffer = null;
  } else if (next.service !== "carpet") next.unverifiedDryerBundle = false;
  if (requested) {
    next.service = "carpet";
    next.requestedFiveRoomOffer = requested;
  } else if (next.service !== "carpet") {
    next.requestedFiveRoomOffer = null;
  }

  if (unsupportedVoiceScope(utterance) || quoteOnlyService(next.service)) next.quoteOnly = true;
  const fixedOffer = spokenFixedOffer(utterance);
  if (fixedOffer && !requested && next.service !== "carpet") {
    next.service = fixedOffer === "DRYER175" ? "dryer" : "duct";
    next.promotionCode = fixedOffer;
  }
  if (next.service === "duct" && !["DUCT349","DUCTDRY525"].includes(next.promotionCode || "")) next.promotionCode = null;
  if (next.service === "dryer") {
    const choice=dryerPlacementChoice(utterance);
    if(choice)next.dryerPlacement=choice;
    next.promotionCode = next.dryerPlacement==="addon"?null:"DRYER175";
  }
  if(next.promotionCode==="FIVEDRY229"||next.promotionCode==="DUCTDRY525")next.dryerPlacement="addon";
  if (next.service === "carpet") {
    next.promotionCode = next.carpetAreas && !next.unverifiedDryerBundle
      ? next.requestedFiveRoomOffer
        ? next.carpetAreas <= 5 ? next.requestedFiveRoomOffer : null
        : carpetPromotionFor(next.carpetAreas)?.code || null
      : null;
  } else if (next.service && !next.promotionCode && !(next.service==="dryer"&&next.dryerPlacement==="addon")) {
    next.promotionCode = defaultPromotionFor(next.service)?.code || null;
  }
  if (next.service !== state.service || next.promotionCode !== state.promotionCode || next.carpetAreas !== state.carpetAreas) next.fixedScopeConfirmed = false;
  else if (fixedScopeAnswer(state,utterance)) {next.fixedScopeConfirmed = true; next.confirmed=false;}
  if(next.service!==state.service||next.promotionCode!==state.promotionCode||next.carpetAreas!==state.carpetAreas||next.petTreatment!==state.petTreatment||next.dryerPlacement!==state.dryerPlacement)next.bookingIntentConfirmed=false;
  // A change to the service or quoted scope needs another spoken confirmation.
  if (next.service !== state.service || next.promotionCode !== state.promotionCode ||
      next.carpetAreas !== state.carpetAreas || next.petTreatment !== state.petTreatment || next.address !== state.address || next.zip !== state.zip || next.requestedDate !== state.requestedDate || next.requestedWindow !== state.requestedWindow || next.requestedMinute !== state.requestedMinute) next.confirmed = false;
  return next;
}

export function carpetPromotionFor(areas: number): Promotion | null {
  if (areas <= 3) return promotionByCode("CARPET119");
  if (areas <= 5) return promotionByCode("FIVESTEAM");
  if (areas <= 10) return promotionByCode("CARPET350");
  return null;
}

export function defaultPromotionFor(service: VoiceService | null): Promotion | null {
  if (service === "dryer") return DRYER_PROMOTION;


  return null;
}

export function quoteForVoiceState(state: VoiceCallState): VoiceQuote | null {
  if (state.service==="dryer" && state.dryerPlacement==="addon")return null;
  if (state.carpetAdvice || state.pendingDryerClarification || state.awaitingCartItem || state.masterSizePending || state.quoteOnly || quoteOnlyService(state.service) || state.cartReviewPending || state.cartUncertain || state.callbackDifferent || state.contactReviewPending) return null;
  const cart=state.cartServices;
  if(cart && (cart.length===0 || (cart.length===1 && cart[0]!==state.service)))return null;
  if(cart && cart.length>1 && !(cart.length===2 && cart.includes("dryer") && ((cart.includes("carpet") && state.promotionCode==="FIVEDRY229" && Boolean(state.carpetAreas && state.carpetAreas<=5))||(cart.includes("duct") && state.promotionCode==="DUCTDRY525"))))return null;
  const promotion = state.promotionCode
    ? voicePromotion(state.promotionCode)
    : defaultPromotionFor(state.service);
  if (!promotion || (state.service==="duct" && !["DUCT349","DUCTDRY525"].includes(promotion.code)) || (state.service==="dryer" && promotion.code!=="DRYER175") || (state.service==="upholstery" && promotion.kind!=="upholstery") || (state.service==="carpet" && promotion.kind!=="carpet")) return null;
  const serviceCents = Math.round(promotion.price * 100);
  const items: VoiceQuote["items"] = [
    {
      kind: "service",
      label: `${promotion.name} (${promotion.code})`,
      detail: promotion.summary,
      quantity: 1,
      unitPriceCents: serviceCents,
      amountCents: serviceCents
    }
  ];
  if (["FIVEDEEP","FIVEPET"].includes(promotion.code) && (state.service!=="carpet" || !state.carpetAreas || state.carpetAreas>5 || state.cartServices&&state.cartServices.length!==1 || state.petTreatment))return null;
  if (state.petTreatment && (state.service==="carpet" || state.service==="upholstery")) {
    items.push({
      kind: "addon",
      label: "Pet enzyme and odor treatment",
      detail: "Planning allowance; affected areas and severity are confirmed before work begins",
      quantity: 1,
      unitPriceCents: PET_TREATMENT_CENTS,
      amountCents: PET_TREATMENT_CENTS
    });
  }
  items.push({
    kind: "fee",
    label: "Environmental Waste Fee (ENVMT)",
    detail: "Required on every order; amount may be adjusted by the office",
    quantity: 1,
    unitPriceCents: ENVMT_CENTS,
    amountCents: ENVMT_CENTS
  });
  const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
  return {
    promotion,
    items,
    totalCents,
    depositCents: Math.ceil(totalCents * DEPOSIT_PERCENT / 100)
  };
}

export function nextVoiceQuestion(state: VoiceCallState): string | null {
  if (state.quoteOnly || quoteOnlyService(state.service)) return null;
  if (!state.service) return "For vendors, suppliers, or work orders, say vendor or speak to the office. For customer service, which service do you need? Just tell me what you need in your own words. We help with carpet cleaning, air duct cleaning, dryer vent cleaning, upholstery, rugs, mattresses, floor care, move-out cleaning, HVAC and other specialty requests.";
  if(state.service==="dryer" && !state.dryerPlacement)return DRYER_PLACEMENT_PROMPT;
  if(state.service==="dryer" && state.dryerPlacement==="addon")return "What other cleaning service would you like to add to the same appointment?";
  if (!state.customerName) return "May I have your first and last name?";
  if(state.masterSizePending)return "You mentioned a master bedroom. Is it a standard room up to 250 square feet, or a large or oversized room that counts as two carpeted areas? Please say standard or large.";
  if (state.service === "carpet" && !state.carpetAreas) {
    return "How many carpeted rooms or areas need cleaning? A large master bedroom counts as two areas.";
  }
  if (state.service === "carpet" && state.carpetAreas && !state.promotionCode) {
    return null;
  }
  if ((state.service === "carpet" || state.service === "upholstery") && state.petTreatment === null) {
    return "Do you need pet enzyme treatment or odor removal added?";
  }
  if (state.service==="duct" && !state.promotionCode) return "Would you like complete air duct cleaning with sanitizer for 349 dollars, or complete air ducts with dryer vent and sanitizer for 525 dollars? Please say air ducts with sanitizer or air ducts with dryer vent.";
  if(["FIVEDEEP","FIVEPET"].includes(state.promotionCode||"")&&!state.fixedScopeConfirmed)return "Is this one residential address with no more than five standard carpeted areas, counting a large master as two, and no severe contamination or specialty restoration required? Please say yes or no.";
  if (needsFixedScope(state) && !state.fixedScopeConfirmed) return state.service==="duct"
    ? "Is this one residential HVAC system with safely accessible components" + (state.promotionCode==="DUCTDRY525" ? " and one standard safely accessible dryer vent" : "") + ", with no repair, mold treatment or unusual access required? Please say yes or no."
    : "Is this one standard safely accessible dryer vent"+(state.promotionCode==="FIVEDRY229"?" and no more than five standard carpeted areas, counting a large master bedroom as two areas":"")+", with no repair, parts or unusual access required? Please say yes or no.";
  if (!state.bookingIntentConfirmed) {
    const price=quoteForVoiceState(state);
    return "Are you ready to book the actual service"+(price?" at the planning total of "+money(price.totalCents)+", with a 20 percent deposit of "+money(price.depositCents):"")+", or do you only need a remote estimate? Please say book service or estimate only.";
  }
  if (!state.requestedDate) return "What specific date would you prefer for your appointment?"
  if (!state.requestedWindow) {
    return (state.preferredTimeText?"I noted your preferred time of "+state.preferredTimeText+". ":"")+"What time would you prefer? Please say a specific time during our 9 AM to 6 PM service day. I will check whether enough time is available for your services.";
  }
  if (!state.zip) return "What is the five-digit ZIP code for the service address?";
  const locationCheck=locationNumberQuestion(state);if(locationCheck)return locationCheck;
  if (!state.address) return "What is the street address where the cleaning will be performed?";
  if (!state.confirmed) return confirmationQuestion(state);
  return null;
}

export const STAIN_NOTICE="All stains and dye to fabrics are not guaranteed to be removed from all materials.";
export function needsStainNotice(services:VoiceService[]):boolean{return services.some(x=>["carpet","upholstery","rug","mattress","luxury_furniture","restoration","combo","pet_odor"].includes(x));}
export function confirmationQuestion(state: VoiceCallState): string {
 const quote=quoteForVoiceState(state);
 if(!quote)return "The DCA office needs to review this request. Would you like live support now?";
 const scope=quote.promotion.summary;
 const lineItems=quote.items.map(item=>item.label+", "+money(item.amountCents)).join("; ");
 const disclosure=needsStainNotice(state.cartServices||[state.service!])?" "+STAIN_NOTICE:"";
 return `I have ${quote.promotion.name}. ${scope} ${state.carpetAreas?"Carpet areas requested: "+state.carpetAreas+". ":""}Itemized order: ${lineItems}. Your service address is ${spokenStreet(state.address||"")}, ${state.city||""}, ZIP ${spokenDigits(state.zip||"")}, for ${state.requestedDate} at ${appointmentTimeLabel(state)} in the ${windowLabel(state.requestedWindow)} window. The planning total is ${money(quote.totalCents)} including the environmental fee. A 20 percent deposit of ${money(quote.depositCents)} is required before the appointment is confirmed.${disclosure} Please explicitly confirm this entire order and appointment. Is all of that correct?`;
}

export function windowLabel(value: ArrivalWindow | null): string {
  if (value === "late_afternoon") return "late afternoon";
  return value || "requested window";
}

export function appointmentTimeLabel(state:Pick<VoiceCallState,"requestedWindow"|"requestedMinute">):string{
 return state.requestedWindow?minuteLabel(state.requestedMinute??legacyWindowMinute(state.requestedWindow)):"requested time";
}
export function appointmentTime(state: Pick<VoiceCallState, "requestedDate" | "requestedWindow" | "requestedMinute">): Date | null {
  if (!state.requestedDate || !state.requestedWindow) return null;
  const minute=state.requestedMinute??legacyWindowMinute(state.requestedWindow);
  if(windowForMinute(minute)!==state.requestedWindow)return null;
  const hour=Math.floor(minute/60);
  const [year, month, day] = state.requestedDate.split("-").map(Number);
  if (![year, month, day].every(Number.isFinite)) return null;

  // Convert an Atlanta wall-clock appointment to a UTC instant without adding
  // a date library. The second pass accounts for daylight-saving changes.
  const wanted = Date.UTC(year, month - 1, day, hour, minute%60, 0);
  let guess = wanted;
  for (let pass = 0; pass < 2; pass++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    })
      .formatToParts(new Date(guess))
      .reduce<Record<string, number>>((all, part) => {
        if (part.type !== "literal") all[part.type] = Number(part.value);
        return all;
      }, {});
    const observed = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
    guess += wanted - observed;
  }
  const result = new Date(guess);
  return Number.isNaN(result.getTime()) ? null : result;
}

export function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function stateIsBookable(state: VoiceCallState): boolean {
  return Boolean(
    state.customerName &&
      state.service &&
      state.promotionCode &&
      state.zip && state.zipConfirmed===true &&
      state.address && state.streetNumberConfirmed===true &&
      state.requestedDate &&
      state.requestedWindow &&
      state.confirmed && state.bookingIntentConfirmed===true &&
      (state.service!=="dryer"||state.dryerPlacement==="standalone") &&
      (!needsFixedScope(state) || state.fixedScopeConfirmed) &&
      !state.quoteOnly && !state.estimateOnly &&
      quoteForVoiceState(state)
  );
}

export function modelExtractionInstructions(today: string): string {
  return `You extract booking details from one caller utterance for DCA Cleaning Solutions. Today is ${today} in Atlanta, Georgia. Return only the required JSON. Never invent a field. Convert a clearly stated appointment date to YYYY-MM-DD. Map morning, afternoon, and late afternoon to the allowed values. Treat a five-room carpet plus dryer vent request as carpet. Map carpet or rug cleaning to carpet, standalone dryer vent cleaning to dryer, air duct cleaning to duct; map HVAC tune-up, maintenance and repair to hvac, never to cleaning. Map couch or furniture cleaning to upholstery, and turnover or moving cleaning to move. Recognize published codes CARPET119, FIVESTEAM, FIVEDRY229, CARPET199, CARPET350, DUCT349, DUCTDRY525, DRYER175, UPHOLSTERY199, MOVE249, MOVE399, MOVE599, and COMBO498. Set wantsCommercial for every commercial-service call or commercial quote, including apartments, property management, facilities, office buildings, churches, hotels, restaurants, schools, warehouses, and retail stores. Set wantsHuman when the caller asks for a person, Shacole, a manager, a complaint, a refund, or an emergency; do not set wantsHuman solely because the request is commercial. Set wantsToEnd only when the caller clearly declines service or asks to end. Set confirmed true only when the caller clearly confirms the full summary. A plain yes can confirm only when the current question is the final booking confirmation.`;
}

export const voicePatchSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    customerName: { type: ["string", "null"] },
    service: { type: ["string", "null"], enum: ["carpet", "duct", "dryer", "upholstery", "move", "hvac", null] },
    promotionCode: { type: ["string", "null"] },
    carpetAreas: { type: ["integer", "null"] },
    petTreatment: { type: ["boolean", "null"] },
    zip: { type: ["string", "null"] },
    address: { type: ["string", "null"] },
    requestedDate: { type: ["string", "null"] },
    requestedWindow: {
      type: ["string", "null"],
      enum: ["morning", "afternoon", "late_afternoon", null]
    },
    confirmed: { type: ["boolean", "null"] },
    wantsHuman: { type: ["boolean", "null"] },
    wantsCommercial: { type: ["boolean", "null"] },
    wantsToEnd: { type: ["boolean", "null"] }
  },
  required: [
    "customerName",
    "service",
    "promotionCode",
    "carpetAreas",
    "petTreatment",
    "zip",
    "address",
    "requestedDate",
    "requestedWindow",
    "confirmed",
    "wantsHuman",
    "wantsCommercial",
    "wantsToEnd"
  ]
} as const;
