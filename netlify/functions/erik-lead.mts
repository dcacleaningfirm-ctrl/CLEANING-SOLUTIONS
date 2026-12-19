import type { Config } from "@netlify/functions";
import { authorisedErik, readErikLead, ERIK_SOURCE, ERIK_FORM } from "../../lib/erik-lead.js";
import { genericAdapter, ingestLead, recordIntakeFailure } from "../../lib/lead-intake.js";
import { db } from "../../db/index.js";
import { sql } from "drizzle-orm";

const json = (status: number, data: unknown) => Response.json(data, {status, headers: {"cache-control":"no-store","x-robots-tag":"noindex, nofollow"}});
export default async (req: Request) => {
  if (req.method !== "POST") return json(405,{error:"Use the lead submission form."});
  const expected = process.env.ERIK_LEAD_TOKEN || "";
  if (!expected || expected.length < 24) return json(503,{error:"Lead access is not configured."});
  const token = (req.headers.get("authorization") || "").replace(/^Bearer /i,"");
  if (!authorisedErik(token, expected)) return json(401,{error:"Invalid access code. Ask DCA for the private link."});
  if (process.env.CONTEXT && process.env.CONTEXT !== "production") return json(503,{error:"Submissions are only accepted on the live DCA site."});
  let data;
  try {
    const body = await req.text();
    if (body.length > 16000) return json(413,{error:"Submission is too large."});
    data = readErikLead(JSON.parse(body));
  } catch (error) {
    return json(400,{error:error instanceof SyntaxError ? "Invalid submission." : error instanceof Error ? error.message : "Check the form."});
  }
  try {
    // Serialize partner submissions sharing a callback number, including retries.
    // Use the existing customer matching / lead events / office push workflow.
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"dca-erik:" + data.phone}))`);
      await ingestLead(genericAdapter(data, {source:ERIK_SOURCE, sourceRef:data.sourceRef}));
    });
    return json(201,{ok:true});
  } catch (error) {
    await recordIntakeFailure({source:ERIK_SOURCE, sourceRef:data.sourceRef, formName:ERIK_FORM, payload:data, error});
    return json(500,{error:"Could not confirm delivery. Retry the same submission or call the DCA office."});
  }
};

export const config: Config = {path:"/api/partner/erik", rateLimit:{action:"rate_limit",windowLimit:30,windowSize:60,aggregateBy:"ip"}};
