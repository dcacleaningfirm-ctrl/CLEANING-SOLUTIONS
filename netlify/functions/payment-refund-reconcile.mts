import type { Config, Context } from "@netlify/functions";
import { shouldSkipScheduledWork } from "../../lib/scheduled-site-guard.js";

export default async (_req: Request, context: Context) => {
  if (shouldSkipScheduledWork(context)) return new Response(null, { status: 204 });
  const apiKey = Netlify.env.get("CLOVER_API_KEY") || "";
  const environment = Netlify.env.get("CLOVER_ENVIRONMENT") || "sandbox";

  if (!apiKey) {
    console.warn("payment-refund-reconcile skipped: CLOVER_API_KEY is not configured");
    return;
  }

  const { queueOfficeRecordedPaymentAlert, alertOfficePhone } = await import("../../lib/owner-push.js");
  const { alertOfficePayment } = await import("../../lib/office-payment-alert.js");
  const { reconcileRecentCloverRefunds } = await import("../../lib/clover-refund-reconcile.js");
  const result = await reconcileRecentCloverRefunds({ apiKey, environment }, 75);
  const {confirmedAlerts,...stats}=result;
  console.log("payment-refund-reconcile", stats);
  // Newly recorded staff charges use the same durable, charge-keyed phone
  // claim as immediately successful staff charges; retries do not alert twice.
  for(const alert of confirmedAlerts){
    if(alert.staff) queueOfficeRecordedPaymentAlert(context,alert.jobId,alert.chargeId);
    else if(typeof context.waitUntil==="function"){
      context.waitUntil(alertOfficePayment(alert).catch(()=>false));
    } else console.warn("Recovered payment office alert unavailable",{jobId:alert.jobId});
  }
  if(result.changed && typeof context.waitUntil==="function")
    context.waitUntil(alertOfficePhone(result.changed + " Clover refund record(s) were reconciled. Review DCA Pro.", "dashboard"));
};

export const config: Config = {
  schedule: "15,45 * * * *"
};
