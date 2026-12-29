import { promotionByCode, type Promotion } from "./promotions.ts";

export const DCA_BUSINESS_NUMBER = "+14704853123";
export const SHACOLE_NUMBER = "+14047033704";
export const JAMES_COMMERCIAL_NUMBER = "+14047162720";
export const ENVMT_CENTS = 2500;
export const PET_TREATMENT_CENTS = 6500;
export const DEPOSIT_PERCENT = 20;

export type VoiceService = "carpet" | "duct" | "dryer" | "upholstery" | "move";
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
  requestedFiveRoomOffer?: "FIVESTEAM" | "FIVEDRY229" | null;
  unverifiedDryerBundle?: boolean;
  carpetAreas: number | null;
  fixedScopeConfirmed?: boolean;
  quoteOnly?: boolean;
  petTreatment: boolean | null;
  zip: string | null;
  address: string | null;
  requestedDate: string | null;
  requestedWindow: ArrivalWindow | null;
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
  if (/\btoday\b/.test(lower)) return today;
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

/**
 * Keeps the guided booking interview usable during a temporary AI/API outage.
 * This intentionally handles only the answer expected at the current step.
 */
export function fallbackVoiceTurn(
  state: VoiceCallState,
  utterance: string,
  today: string
): VoiceTurnPatch {
  const raw = clean(utterance, 240);
  const lower = raw.toLowerCase();
  if (!raw) return {};
  if (/\b(goodbye|hang up|never mind|cancel this call|no service)\b/.test(lower)) return { wantsToEnd: true };
  if (/\bcommercial\b|\bapartment (?:complex|community|property)\b|\bproperty manager\b|\bfacilit(?:y|ies)\b|\boffice building\b|\bchurch\b|\bhotel\b|\brestaurant\b|\bschool\b|\bwarehouse\b|\bretail store\b/.test(lower)) {
    return { wantsCommercial: true };
  }
  if (/\b(person|human|representative|manager|office|live support|shacole)\b/.test(lower)) return { wantsHuman: true };

  if (!state.customerName) {
    const name = raw.replace(/^(?:my name is|this is|i am|i'm)\s+/i, "").replace(/[^a-z .'-]/gi, "").trim();
    return name.length >= 2 ? { customerName: name } : {};
  }
  if (!state.service) {
    if (/\b(carpet|rug|room)\b/.test(lower)) return { service: "carpet" };
    if (/\b(?:air ducts?|ducts?|hvac)\b/.test(lower)) return { service: "duct" };
    if (/\bdryer[ -]+vent\b/.test(lower)) return { service: "dryer" };
    if (/\b(upholstery|couch|sofa|furniture|chair)\b/.test(lower)) return { service: "upholstery" };
    if (/\b(move[ -]?(?:in|out)|moving|turnover)\b/.test(lower)) return { service: "move" };
    return {};
  }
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
  if (!state.zip) {
    const zip = raw.match(/\b\d{5}\b/)?.[0];
    return zip ? { zip } : {};
  }
  if (!state.address) {
    const address = raw.replace(/^(?:the address is|my address is|it is|it's)\s+/i, "").trim();
    return /\d/.test(address) && address.length >= 5 ? { address } : {};
  }
  if (!state.requestedDate) {
    const requestedDate = fallbackDate(raw, today);
    return requestedDate ? { requestedDate } : {};
  }
  if (!state.requestedWindow) {
    if (/\blate afternoon\b|\bevening\b/.test(lower)) return { requestedWindow: "late_afternoon" };
    if (/\bafternoon\b/.test(lower)) return { requestedWindow: "afternoon" };
    if (/\bmorning\b/.test(lower)) return { requestedWindow: "morning" };
    return {};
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
  return state.service === "duct" || state.service === "dryer" || state.promotionCode === "FIVEDRY229";
}
function affirmative(utterance:string): boolean { return /^(?:yes|yeah|yep|correct|that is correct|that's correct|that is right|that's right|one standard accessible system|one standard accessible vent)[.! ]*$/i.test(utterance.trim()); }
export function unsupportedVoiceScope(utterance:string): boolean {
  return /\b(?:repair(?:s|ing)?|recharge|refrigerant|coolant|mold|flood|water damage|roof|inaccessible|blocked access|heavy buildup|multiple|(?:two|three|four|five|[2-9]|\d{2,})\s+(?:hvac\s+)?(?:systems?|units?|dryer vents?))\b/i.test(utterance);
}
function spokenFixedOffer(utterance:string): "DUCT349"|"DUCTDRY525"|"DRYER175"|null {
  const words=utterance.toLowerCase();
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
  if (["carpet", "duct", "dryer", "upholstery", "move"].includes(String(patch.service))) {
    if (next.service !== patch.service) next.promotionCode = null;
    next.service = patch.service as VoiceService;
  }
  const code = clean(patch.promotionCode, 30).toUpperCase();
  if (code && voicePromotion(code) && !["DUCT349","DUCTDRY525","DRYER175","DUCT299","VENTS199"].includes(code)) next.promotionCode = code;
  const areas = Number(patch.carpetAreas);
  if (Number.isInteger(areas) && areas > 0 && areas <= 40) next.carpetAreas = areas;
  if (typeof patch.petTreatment === "boolean") next.petTreatment = patch.petTreatment;
  const zip = clean(patch.zip, 10).match(/\d{5}/)?.[0];
  if (zip) next.zip = zip;
  const address = clean(patch.address, 240);
  if (address) next.address = address;
  const date = validDate(patch.requestedDate);
  if (date) next.requestedDate = date;
  if (["morning", "afternoon", "late_afternoon"].includes(String(patch.requestedWindow))) {
    next.requestedWindow = patch.requestedWindow as ArrivalWindow;
  }
  if (patch.confirmed === true) next.confirmed = true;

  const requested = spokenFiveRoomOffer(utterance, state.service === "carpet" ? state.service : next.service, next.carpetAreas);
  const lower = utterance.toLowerCase();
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

  if (unsupportedVoiceScope(utterance) || next.service === "move") next.quoteOnly = true;
  const fixedOffer = spokenFixedOffer(utterance);
  if (fixedOffer && !requested && next.service !== "carpet") {
    next.service = fixedOffer === "DRYER175" ? "dryer" : "duct";
    next.promotionCode = fixedOffer;
  }
  if (next.service === "duct" && !["DUCT349","DUCTDRY525"].includes(next.promotionCode || "")) next.promotionCode = null;
  if (next.service === "dryer") next.promotionCode = "DRYER175";
  if (next.service === "carpet") {
    next.promotionCode = next.carpetAreas && !next.unverifiedDryerBundle
      ? next.requestedFiveRoomOffer
        ? next.carpetAreas <= 5 ? next.requestedFiveRoomOffer : null
        : carpetPromotionFor(next.carpetAreas)?.code || null
      : null;
  } else if (next.service && !next.promotionCode) {
    next.promotionCode = defaultPromotionFor(next.service)?.code || null;
  }
  if (next.service !== state.service || next.promotionCode !== state.promotionCode || next.carpetAreas !== state.carpetAreas) next.fixedScopeConfirmed = false;
  else if (fixedScopeAnswer(state,utterance)) {next.fixedScopeConfirmed = true; next.confirmed=false;}
  // A change to the service or quoted scope needs another spoken confirmation.
  if (next.service !== state.service || next.promotionCode !== state.promotionCode ||
      next.carpetAreas !== state.carpetAreas || next.petTreatment !== state.petTreatment || next.address !== state.address || next.zip !== state.zip || next.requestedDate !== state.requestedDate || next.requestedWindow !== state.requestedWindow) next.confirmed = false;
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
  if (service === "upholstery") return promotionByCode("UPHOLSTERY199");

  return null;
}

export function quoteForVoiceState(state: VoiceCallState): VoiceQuote | null {
  if (state.quoteOnly || state.service === "move") return null;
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
  if (state.quoteOnly || state.service==="move") return null;
  if (!state.customerName) return "May I have your first and last name?";
  if (!state.service) {
    return "Which service do you need: carpet cleaning, air duct cleaning, dryer vent cleaning, upholstery cleaning, or move-in or move-out cleaning?";
  }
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
  if (needsFixedScope(state) && !state.fixedScopeConfirmed) return state.service==="duct"
    ? "Is this one residential HVAC system with safely accessible components" + (state.promotionCode==="DUCTDRY525" ? " and one standard safely accessible dryer vent" : "") + ", with no repair, mold treatment or unusual access required? Please say yes or no."
    : "Is this one standard safely accessible dryer vent, with no repair, parts or unusual access required? Please say yes or no.";
  if (!state.zip) return "What is the five-digit ZIP code for the service address?";
  if (!state.address) return "What is the street address where the cleaning will be performed?";
  if (!state.requestedDate) return "What date would you like the appointment?";
  if (!state.requestedWindow) {
    return "Would you prefer morning, afternoon, or late afternoon?";
  }
  if (!state.confirmed) return confirmationQuestion(state);
  return null;
}

export function confirmationQuestion(state: VoiceCallState): string {
  const quote = quoteForVoiceState(state);
  if (!quote) return "The DCA office needs to review this request. Would you like live support now?";
  const pet = state.petTreatment ? " including pet enzyme and odor treatment" : "";
  return `I have ${quote.promotion.name}${pet} at ${state.address}, ZIP ${state.zip}, for ${
    state.requestedDate
  } in the ${windowLabel(state.requestedWindow)}. The planning total is ${money(
    quote.totalCents
  )}, including the ${money(ENVMT_CENTS)} environmental fee. A 20 percent deposit of ${money(
    quote.depositCents
  )} is required before the appointment is confirmed. Is all of that correct?`;
}

export function windowLabel(value: ArrivalWindow | null): string {
  if (value === "late_afternoon") return "late afternoon";
  return value || "requested window";
}

export function appointmentTime(state: Pick<VoiceCallState, "requestedDate" | "requestedWindow">): Date | null {
  if (!state.requestedDate || !state.requestedWindow) return null;
  const hour = state.requestedWindow === "morning" ? 9 : state.requestedWindow === "afternoon" ? 13 : 16;
  const [year, month, day] = state.requestedDate.split("-").map(Number);
  if (![year, month, day].every(Number.isFinite)) return null;

  // Convert an Atlanta wall-clock appointment to a UTC instant without adding
  // a date library. The second pass accounts for daylight-saving changes.
  const wanted = Date.UTC(year, month - 1, day, hour, 0, 0);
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
      state.zip &&
      state.address &&
      state.requestedDate &&
      state.requestedWindow &&
      state.confirmed &&
      (!needsFixedScope(state) || state.fixedScopeConfirmed) &&
      !state.quoteOnly &&
      quoteForVoiceState(state)
  );
}

export function modelExtractionInstructions(today: string): string {
  return `You extract booking details from one caller utterance for DCA Cleaning Solutions. Today is ${today} in Atlanta, Georgia. Return only the required JSON. Never invent a field. Convert a clearly stated appointment date to YYYY-MM-DD. Map morning, afternoon, and late afternoon to the allowed values. Treat a five-room carpet plus dryer vent request as carpet. Map carpet or rug cleaning to carpet, standalone dryer vent cleaning to dryer, air duct cleaning to duct; never map HVAC repair to cleaning. Map couch or furniture cleaning to upholstery, and turnover or moving cleaning to move. Recognize published codes CARPET119, FIVESTEAM, FIVEDRY229, CARPET199, CARPET350, DUCT349, DUCTDRY525, DRYER175, UPHOLSTERY199, MOVE249, MOVE399, MOVE599, and COMBO498. Set wantsCommercial for every commercial-service call or commercial quote, including apartments, property management, facilities, office buildings, churches, hotels, restaurants, schools, warehouses, and retail stores. Set wantsHuman when the caller asks for a person, Shacole, a manager, a complaint, a refund, or an emergency; do not set wantsHuman solely because the request is commercial. Set wantsToEnd only when the caller clearly declines service or asks to end. Set confirmed true only when the caller clearly confirms the full summary. A plain yes can confirm only when the current question is the final booking confirmation.`;
}

export const voicePatchSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    customerName: { type: ["string", "null"] },
    service: { type: ["string", "null"], enum: ["carpet", "duct", "dryer", "upholstery", "move", null] },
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
