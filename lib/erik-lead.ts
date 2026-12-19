import { timingSafeEqual } from "node:crypto";

export const ERIK_SOURCE = "erik_marketing";
export const ERIK_FORM = "erik-referral";
export const ERIK_SERVICES = [
  "Carpet cleaning", "Air duct cleaning", "Dryer vent cleaning",
  "Carpet + dryer vent", "Carpet + air duct", "Upholstery cleaning",
  "Move-in / move-out cleaning", "HVAC repair / maintenance",
  "Mold remediation", "Wood floor cleaning", "Commercial cleaning", "Other"
] as const;

export function authorisedErik(token: string, expected: string) {
  if (!expected || expected.length < 24) return false;
  const a = Buffer.from(token), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
}

export function readErikLead(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid submission.");
  const body = input as Record<string, unknown>;
  const field = (key: string, max: number) => typeof body[key] === "string" ? body[key].trim().slice(0,max) : "";
  const requestId = field("requestId", 40);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) throw new Error("Refresh the form and try again.");
  const customerName = field("customerName",120);
  const phone = field("phone",40).replace(/\D/g,"").replace(/^1(?=\d{10}$)/,"");
  const zip = field("zip",10);
  const service = field("service",100);
  const email = field("email",160);
  const requestedDate = field("requestedDate",10);
  if (!customerName || !/^[2-9]\d{2}[2-9]\d{6}$/.test(phone) || !/^\d{5}$/.test(zip))
    throw new Error("Enter the customer name, a valid US callback number and five-digit ZIP code.");
  if (!(ERIK_SERVICES as readonly string[]).includes(service)) throw new Error("Select a service.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email or leave it blank.");
  if (requestedDate && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) || !Number.isFinite(Date.parse(requestedDate)) || new Date(requestedDate).toISOString().slice(0,10)!==requestedDate))
    throw new Error("Enter a valid preferred date or leave it blank.");
  if (body.permission !== true) throw new Error("Confirm the customer requested follow-up.");
  // Never accept caller-controlled source, pricing, payment, status or marketing consent.
  return {
    sourceRef: "erik:" + requestId.toLowerCase(),
    formName: ERIK_FORM, campaign: "Erik Marketing",
    customerName, phone, email, zip, service, requestedDate,
    address: field("address",200), city: field("city",80), state: "GA",
    promotionName: field("promotionName",200),
    notes: field("notes",2000), contactMethod: "Phone",
    attribution: { utm_source: "Erik Marketing", utm_campaign: "Erik Marketing" }
  };
}
