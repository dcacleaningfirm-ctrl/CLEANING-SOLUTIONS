import type { Config } from "@netlify/functions";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { businessVoiceMessages, employees } from "../../db/schema.js";
import { handleBusinessMessages } from "../../lib/business-messages.js";
import { readSessionCookie } from "../../lib/manager-session.js";

// Separate endpoint and table so ordinary leads, jobs, Grow and customer
// responses cannot accidentally expose a copied business message.
export default async (req: Request) => handleBusinessMessages(req, {
  session: readSessionCookie,
  account: async (id) => {
    const [account] = await db.select({
      id: employees.id,
      role: employees.role,
      active: employees.active,
      mustChangePin: employees.mustChangePin
    }).from(employees).where(eq(employees.id, id));
    return account;
  },
  list: ({ peerPhone, source, referralSource, offset, limit }) => db
    .select()
    .from(businessVoiceMessages)
    .where(and(
      peerPhone ? eq(businessVoiceMessages.peerPhone, peerPhone) : undefined,
      source ? eq(businessVoiceMessages.source, source) : undefined,
      referralSource ? eq(businessVoiceMessages.referralSource, referralSource) : undefined
    ))
    .orderBy(desc(businessVoiceMessages.occurredAt), desc(businessVoiceMessages.id))
    .limit(limit)
    .offset(offset),
  insert: async (message) => {
    const [created] = await db.insert(businessVoiceMessages)
      .values(message)
      .onConflictDoNothing({ target: businessVoiceMessages.id })
      .returning({ id: businessVoiceMessages.id });
    return Boolean(created);
  }
});

export const config: Config = { path: "/api/office-messages" };
