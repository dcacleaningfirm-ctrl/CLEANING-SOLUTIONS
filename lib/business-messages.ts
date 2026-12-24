// Manual business-only history, not an import or a Google Voice integration.
// No caller-provided role, employee ID, provider delivery status or lead mutation.
import { createHash } from "node:crypto";
import { can, type SessionPayload } from "./manager-session.ts";

export const MESSAGE_SOURCES = ["voice_inbound", "forwarded_inbound", "voice_outbound"] as const;
export type MessageSource = typeof MESSAGE_SOURCES[number];
const MAX_BODY = 2000;
const PAGE_SIZE = 50;
const SECURITY_TEXT = /\b(?:otp|one[- ]time(?: password| code| pin| passcode)?|two[- ]factor|2fa|mfa|verification\s+code|verify\s+your\s+(?:account|identity)|(?:login|log[- ]in|sign[- ]in|security|authentication|password[- ]reset|access|recovery)\s+(?:code|pin|passcode|password)|(?:code|passcode|pin)\s+(?:to|for)\s+(?:log[- ]?in|sign[- ]?in|verify|reset|authenticate)|do not share (?:this|your|the) code|password is|credit card number|debit card number|bank account number|social security number)\b/i;

export type MessageInput = {
  id: string; peerPhone: string; contactLabel: string | null;
  source: MessageSource; body: string; occurredAt: Date;
};
export type RecordedMessage = MessageInput & { recordedBy: number; recordedAt: Date };
type Account = { id: number; role: string; active: boolean; mustChangePin: boolean | null };
export interface BusinessMessageDependencies {
  session(req: Request): Promise<SessionPayload | null>;
  account(employeeId: number): Promise<Account | undefined>;
  list(query: { peerPhone: string | undefined; offset: number; limit: number }): Promise<RecordedMessage[]>;
  insert(row: MessageInput & { recordedBy: number }): Promise<boolean>;
  now?: () => Date;
}

function text(value: unknown, limit: number): string {
  if (typeof value !== "string" || value.length > limit) throw new Error("Invalid text or text too long.");
  return value.trim();
}

export function businessPeerPhone(value: unknown): string {
  const raw = text(value, 40);
  if (!/^[+0-9().\s-]+$/.test(raw)) throw new Error("Enter a US business contact phone number.");
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits) || digits === "4704853123") {
    throw new Error("Enter the other party's US phone number, not the office line or a short code.");
  }
  return "+1" + digits;
}

export function readBusinessMessage(value: unknown, now = new Date()): MessageInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid message.");
  const row = value as Record<string, unknown>;
  if (row.businessOnly !== true) throw new Error("Confirm this is a business message with no private or security information.");
  const peerPhone = businessPeerPhone(row.peerPhone);
  const contactLabel = row.contactLabel == null ? "" : text(row.contactLabel, 100);
  const body = text(row.body, MAX_BODY).replace(/\r\n?/g, "\n");
  if (!body) throw new Error("Enter the actual business message text.");
  if (SECURITY_TEXT.test(body) || SECURITY_TEXT.test(contactLabel)) {
    throw new Error("Do not store verification codes, security messages or financial credentials.");
  }
  if (!MESSAGE_SOURCES.includes(row.source as MessageSource)) throw new Error("Choose the evidence for this message.");
  const source = row.source as MessageSource;
  const when = text(row.occurredAt, 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(when)) throw new Error("Enter the original message date and time.");
  const time = Date.parse(when);
  if (!Number.isFinite(time) || time > now.getTime() + 5 * 60_000 || time < Date.UTC(2009, 0, 1)) {
    throw new Error("Enter a valid original message date and time, not the future.");
  }
  // A staff member picks the original minute shown by Voice. A later copy of
  // the same inbound text from email or Voice is one record, not a new message.
  const occurredAt = new Date(Math.floor(time / 60_000) * 60_000);
  const direction = source === "voice_outbound" ? "outbound" : "inbound";
  const id = createHash("sha256").update(JSON.stringify([peerPhone, occurredAt.toISOString(), direction, body])).digest("hex");
  return { id, peerPhone, contactLabel: contactLabel || null, source, body, occurredAt };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
}

export async function handleBusinessMessages(req: Request, deps: BusinessMessageDependencies): Promise<Response> {
  try {
    const session = await deps.session(req);
    if (!session) return json({ error: "Not authenticated" }, 401);
    // Use the ACTIVE employee record each time, not the role inside the signed
    // cookie. Revoking/reassigning an account takes effect on its next request.
    const account = await deps.account(session.employeeId);
    if (!account || account.id !== session.employeeId || !account.active) return json({ error: "Not authenticated" }, 401);
    if (account.mustChangePin || !can(account.role, "business_messages")) return json({ error: "Only an owner or authorized Admin may access business messages." }, 403);
    const url = new URL(req.url);
    if (req.method === "GET") {
      // Recheck authorization when opening an external reply workflow; no
      // record lookup or message content is needed for that check.
      if (url.searchParams.get("access") === "1") return json({ allowed: true });
      let peerPhone: string | undefined;
      const page = Number(url.searchParams.get("page") || 1);
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) return json({ error: "Invalid page." }, 400);
      try {
        const filter = url.searchParams.get("phone");
        if (filter) peerPhone = businessPeerPhone(filter);
      } catch {
        return json({ error: "Enter a valid phone number for the filter." }, 400);
      }
      const rows = await deps.list({ peerPhone, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE + 1 });
      return json({ messages: rows.slice(0, PAGE_SIZE), page, hasMore: rows.length > PAGE_SIZE && page < 1000 });
    }
    if (req.method === "POST") {
      if (req.headers.get("origin") !== url.origin || !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") || "")) {
        return json({ error: "Only same-origin JSON requests are permitted." }, 403);
      }
      // Limit even chunked requests without trusting a client-supplied length.
      const reader = req.body?.getReader();
      if (!reader) return json({ error: "Enter a message." }, 400);
      let length = 0;
      const decoder = new TextDecoder();
      let raw = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 12_000) {
          await reader.cancel();
          return json({ error: "Message too large." }, 413);
        }
        raw += decoder.decode(value, { stream: true });
      }
      raw += decoder.decode();
      let message: MessageInput;
      try { message = readBusinessMessage(JSON.parse(raw), deps.now?.() || new Date()); }
      catch (error) { return json({ error: error instanceof SyntaxError ? "Invalid message." : (error instanceof Error ? error.message : "Invalid message.") }, 400); }
      const inserted = await deps.insert({ ...message, recordedBy: account.id });
      return json({ saved: inserted, duplicate: !inserted }, inserted ? 201 : 200);
    }
    return json({ error: "Method not allowed." }, 405);
  } catch {
    // Do not log contents, credentials, phone numbers, or database errors.
    return json({ error: "Business messages are temporarily unavailable." }, 503);
  }
}
