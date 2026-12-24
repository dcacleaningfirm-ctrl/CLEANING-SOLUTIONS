import type { Config, Context } from "@netlify/functions";
import { reconcileCloverRefundForPayment } from "../../lib/clover-refund-reconcile.js";
import { db } from "../../db/index.js";
import { employees } from "../../db/schema.js";
import { eq } from "drizzle-orm";
import { queueOfficeRecordedPaymentAlert } from "../../lib/owner-push.js";
import { isOwner, readSessionCookie } from "../../lib/manager-session.js";

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(init.headers || {})
    }
  });
}

export default async (req: Request, context:Context) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, { status: 405 });
  const session = await readSessionCookie(req);
  if (!session) return json({ error: "Sign in again" }, { status: 401 });
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({error:"Invalid origin"},{status:403});
  const [owner] = await db.select({role:employees.role,active:employees.active,mustChangePin:employees.mustChangePin})
    .from(employees).where(eq(employees.id,session.employeeId)).limit(1);
  if (!owner?.active || owner.mustChangePin || !isOwner(owner.role))
    return json({ error: "Owner / Super Admin only" }, { status: 403 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body" }, { status: 400 });
  }
  const paymentId = Number(body?.paymentId);
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return json({ error: "A valid payment id is required" }, { status: 400 });
  }

  const apiKey = Netlify.env.get("CLOVER_API_KEY") || "";
  const environment = Netlify.env.get("CLOVER_ENVIRONMENT") || "sandbox";
  if (!apiKey) return json({ error: "Clover is not configured" }, { status: 503 });

  try {
    const result = await reconcileCloverRefundForPayment(paymentId, { apiKey, environment },typeof body?.chargeId==="string"?body.chargeId:undefined);
    if (!result.ok) {
      if (result.reason === "missing") return json({ error: "Payment not found" }, { status: 404 });
      if (result.reason === "not_clover_charge") {
        return json({ error: "This payment needs verification. For an unknown attempt, enter the actual Clover charge ID matching its original reference. Do not charge again." }, { status: 409 });
      }
      if (result.reason === "refunded_pending_capture") {
        return json({error:"This pending capture has a refund. Its ledger requires separate verified capture/refund reconciliation. Do not collect again."},{status:409});
      }
      return json({ error: "Clover charge lookup failed", detail: "Check the original reference, amount and status in Clover; do not charge again." }, { status: 502 });
    }
    if ("confirmedStaff" in result && result.confirmedStaff)
      queueOfficeRecordedPaymentAlert(context,result.jobId,result.chargeId);
    return json(result);
  } catch (error) {
    console.error("manager payment reconcile failed", { paymentId, error });
    return json({ error: "Could not reconcile this Clover payment" }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/manager-payment-reconcile",
  method: "POST"
};
