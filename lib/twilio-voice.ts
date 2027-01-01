import crypto from "node:crypto";

// Twilio supports Ayanda Neural in South African English; recognition remains US English.
export const DCA_VOICE = "Polly.Ayanda-Neural";
export const DCA_SAY_LANGUAGE = "en-ZA";
export const DCA_ASR_LANGUAGE = "en-US";

export function escapeXml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char] as string
  );
}

export function twiml(inner: string, status = 200): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, {
    status,
    headers: { "content-type": "text/xml; charset=utf-8", "cache-control": "no-store" }
  });
}

export function say(message: string): string {
  return `<Say voice="${DCA_VOICE}" language="${DCA_SAY_LANGUAGE}">${escapeXml(message)}</Say>`;
}

export function gather(question: string, action = "/api/voice/turn"): string {
  // Include service vocabulary on every conversational Gather, since callers
  // can interrupt name, scheduling and clarification prompts with a service.
  const hints=(/which service do you need|anything else|add or remove|air ducts with|tell me what you need|your only service|what other cleaning service/i.test(question)?' numDigits="1"':"")+' hints="dryer vent cleaning,drier vent cleaning,dryer vent,dryer lint,standalone,add-on,air duct cleaning,air ducts with sanitizer,carpet cleaning,five rooms,upholstery cleaning,area rug cleaning,mattress cleaning,tile and grout,hardwood floor,HVAC tune-up,HVAC maintenance,HVAC repair,move out cleaning,odor treatment,water extraction,vendor,work order,supplier,property management,speak to the office,live support,yes,no,done"';
  return `<Gather input="speech dtmf" language="${DCA_ASR_LANGUAGE}" action="${escapeXml(action)}" method="POST" timeout="7" speechTimeout="3" actionOnEmptyResult="true"${hints}>${say(
    question
  )}</Gather>`;
}

export function gatherPayment(message: string, action = "/api/voice/turn"): string {
  return `<Gather input="dtmf speech" language="${DCA_ASR_LANGUAGE}" action="${escapeXml(action)}" method="POST" timeout="60" speechTimeout="auto" numDigits="1" actionOnEmptyResult="true">${say(
    message
  )}</Gather>`;
}

export function transfer(number: string, introduction?: string): string {
  const introductionXml = introduction ? say(introduction) : "";
  return `${introductionXml}<Dial timeout="25" answerOnBridge="true" action="/api/voice/missed-call" method="POST"><Number>${escapeXml(
    number
  )}</Number></Dial>`;
}

export function publicWebhookUrl(req: Request, expectedPath?: string): string {
  const override = (process.env.VOICE_PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");
  const url = new URL(req.url);
  // Netlify may expose its internal function route through Request.url even
  // when the caller used a custom path. Twilio signs the exact public URL it
  // called, so use the configured route rather than a rewritten internal one.
  return override ? `${override}${expectedPath || url.pathname}${url.search}` : url.toString();
}

export function validTwilioSignature(
  url: string,
  params: URLSearchParams,
  signature: string,
  authToken: string
): boolean {
  if (!signature || !authToken) return false;
  // Twilio uses JavaScript's default, case-sensitive UTF-16 ordering for both
  // parameter names and repeated values. localeCompare() uses linguistic
  // collation and produces a different order for keys such as CallSid/Called.
  const keys = Array.from(new Set(params.keys())).sort();
  const payload = keys.reduce((value, key) => {
    const items = Array.from(new Set(params.getAll(key))).sort();
    return items.reduce((all, item) => `${all}${key}${item}`, value);
  }, url);
  const expected = crypto.createHmac("sha1", authToken).update(payload).digest("base64");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// A vendor or dispatch caller can bypass booking even if their request also
// includes a service name. Do not treat a building or commercial quote alone
// as vendor dispatch, and do not infer verified vendor identity.
export function vendorOfficeRequest(utterance: string): boolean {
  const text = utterance.trim();
  return /^(?:the )?(?:vendors?|suppliers?|work[ -]?orders?|purchase[ -]?orders?|dispatch)[.! ]*$/i.test(text)
    || /^(?:vendors?|suppliers?|dispatch)\b.{0,50}\b(?:calling|with|from|about|office)\b/i.test(text)
    || /\b(?:i am|i'm|i m|we are|we're|this is|calling as)\s+(?:a |an |the )?(?:vendor|supplier|dispatch)\b/i.test(text)
    || /\b(?:calling|call|about|regarding|have|received|send|submit|confirm|new|existing)\b.{0,45}\b(?:work[ -]?order|purchase[ -]?order|vendor|supplier)\b/i.test(text)
    || /^(?:work[ -]?order|purchase[ -]?order)\s+(?:number|#|[0-9])/i.test(text)
    || /^(?:the )?office[.! ]*$/i.test(text)
    || /\b(?:speak|talk|connect|transfer|put me through)\b.{0,65}\b(?:office|shacole|live (?:person|support))\b/i.test(text)
    || /^(?:live support|office staff|office representative)[.! ]*$/i.test(text);
}

export function likelyHumanRequest(utterance: string): boolean {
  return /\b(person|human|representative|agent|manager|shacole|office|complaint|refund|emergency)\b/i.test(
    utterance
  );
}

export function likelyCommercialRequest(utterance: string): boolean {
  return /\bcommercial\b|\bapartment (?:complex|community|property)\b|\bproperty manager\b|\bfacilit(?:y|ies)\b|\boffice (?:building|cleaning)\b|\bchurch\b|\bhotel\b|\brestaurant\b|\bschool\b|\bwarehouse\b|\bretail store\b/i.test(
    utterance
  );
}
