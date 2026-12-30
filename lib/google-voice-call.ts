// Google Voice has no verified real-time call-event API on DCA's existing plan.
// This records only an office-checked incoming service inquiry, not a provider
// webhook, and does not infer source or customer identity from the caller ID.
import { createHash } from "node:crypto";
export const GV_CALL_PREFIX = "gv-office:";
export const GV_CALL_FORM = "verified-google-voice-call";
export const GV_SOURCES = [
  ["phone","Unknown — phone call"],
  ["google_business","Google Business Profile"],
  ["bbb","BBB / BBB-managed ads"],
  ["google_ads","Google Ads (other)"],
  ["meta","Facebook / Instagram"],
  ["citylocal","CityLocal"],
  ["ceohero","CEOHero / LeadLove"],
  ["goodzer","Goodzer"],
  ["nextdoor","Nextdoor"],
  ["erik_marketing","Erik Marketing"],
  ["chatgpt","ChatGPT"],
  ["website","Website"],["square","Square turnover site"],
  ["customer_referral","Customer referral"],
  ["vendor","Vendor / property management"],
  ["other","Other — described in evidence"]
] as const;
const known = new Set<string>(GV_SOURCES.map(s => s[0]));
const kinds = new Set(["caller_stated","campaign_record","referral_record"]);
export function officePhone(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^[+\d ().-]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g,"").replace(/^1(?=\d{10}$)/,"");
  return /^[2-9]\d{9}$/.test(digits) ? digits : null;
}
const clean = (v: unknown, n: number) => typeof v === "string" ? v.trim().slice(0,n) : "";
export const isOfficeCall = (ref: unknown) => typeof ref === "string" && /^gv-office:[a-f0-9]{64}$/.test(ref);
export function readOfficeCall(body: Record<string, unknown>, now = new Date()) {
  if (body.googleVoiceChecked !== true || body.callMode !== true)
    throw new Error("Confirm the incoming service inquiry in Google Voice first.");
  const phone = officePhone(body.phone);
  if (!phone) throw new Error("Enter the caller's actual 10-digit phone number.");
  const at = clean(body.callAt, 40);
  // Accept only a real ISO UTC minute or second, not ambiguous local inputs.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(at))
    throw new Error("Enter the actual call date and time from Voice.");
  const callAt = new Date(at);
  if (!Number.isFinite(callAt.getTime()) || callAt.toISOString() !== at || callAt > now ||
      now.getTime()-callAt.getTime() > 365*86400000)
    throw new Error("Call must be within the past year, not in the future.");
  // Provider time is often only minute precision. A same-number same-minute
  // collision is flagged for review, never automatically credited twice.
  const minute = Math.floor(callAt.getTime()/60000);
  const sourceRef = GV_CALL_PREFIX + createHash("sha256").update(JSON.stringify(["4704853123",phone,minute])).digest("hex");
  const evidence = readOfficeCallSource(body);
  const raw = {
    provider:"google_voice_manual",
    officeLine:"4704853123",
    ...evidence,
    callAt:callAt.toISOString()
  };
  return {phone, callAt, sourceRef, raw};
}
export function matchesOfficeCustomer(customer: {name:string;phone:string|null;altPhone?:string|null}, name:unknown, phone:unknown) {
  const normalize = (s:unknown) => clean(s,120).replace(/\s+/g," ").toLowerCase();
  const key=officePhone(phone);
  return !!key && !!normalize(name) && normalize(customer.name)===normalize(name) &&
    [customer.phone,customer.altPhone].some(p=>officePhone(p)===key);
}

export function readOfficeCallSource(body: Record<string, unknown>) {
  const source = clean(body.googleVoiceSource,40) || "phone";
  if (!known.has(source)) throw new Error("Choose a listed acquisition source.");
  const evidenceKind = clean(body.googleVoiceEvidenceKind,40);
  const evidenceRef = clean(body.googleVoiceEvidenceRef,240);
  if (source === "vendor" && (evidenceKind !== "vendor_record" || evidenceRef.length < 5))
    throw new Error("Vendor source requires a verified vendor request or work-order record. Enter the company and record/date reference.");
  if (source !== "phone" && source !== "vendor" && (!kinds.has(evidenceKind) || !evidenceRef))
    throw new Error("Known sources need matching caller-stated, campaign or referral evidence; otherwise choose Unknown.");
  if (source === "phone" && evidenceKind === "vendor_record") throw new Error("Choose Vendor / property management for verified vendor evidence, or Unknown without evidence.");
  return {source,evidenceKind:source==="phone" ? "unknown" : evidenceKind,
    evidenceRef:source==="phone" ? null : evidenceRef};
}
