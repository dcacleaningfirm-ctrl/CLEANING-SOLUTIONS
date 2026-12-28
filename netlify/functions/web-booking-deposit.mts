import { and, eq } from "drizzle-orm";
import type { Config, Context } from "@netlify/functions";
import { db } from "../../db/index.js";
import { customers, jobEvents, jobItems, jobs, leadEvents, leads } from "../../db/schema.js";
import { calculateCheckout } from "../../lib/checkout-pricing.js";
import { photoReference, claimPropertyPhotos, contactBinding, propertyPhotosEnabled } from "../../lib/property-photos.js";
import { MOVE_TURNOVER_CODES, turnoverScopeError } from "../../lib/move-turnover-scope.js";
import { ingestLead } from "../../lib/lead-intake.js";
import { ensureVoicePaymentLink, voicePaymentUrl } from "../../lib/voice-payment.js";
import { checkServiceAddress } from "../../lib/service-area-check.js";

function clean(value: unknown, max = 240): string {
  return String(value || "").trim().slice(0, max);
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const bookingRef = clean(body.bookingRef, 100);
  const promotionCode = clean(body.promotionCode, 40).toUpperCase();
  const customerName = clean(body.customerName, 160);
  const phone = clean(body.phone, 40);
  const email = clean(body.email, 200);
  const address = clean(body.address, 240);
  const city = clean(body.city, 100);
  const state = clean(body.state || "GA", 30);
  const zip = clean(body.zip, 20);
  const preferredDate = clean(body.preferredDate, 20);
  const preferredTime = clean(body.preferredTime, 80);
  const customerNotes = clean(body.customerNotes, 1400);
  const attribution = body.attribution && typeof body.attribution === "object"
    ? body.attribution as Record<string, unknown>
    : {};

  if (!bookingRef || !/^[A-Za-z0-9_-]{16,100}$/.test(bookingRef)) {
    return Response.json({ error: "Booking reference is invalid" }, { status: 400 });
  }
  if (!customerName || !phone || !email) {
    return Response.json({ error: "Name, phone and email are required." }, { status: 400 });
  }
  if (preferredDate) {
    const date = new Date(preferredDate + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== preferredDate ||
        date.getUTCDay() === 0) {
      return Response.json({ error: "Choose a valid appointment date Monday through Saturday." }, { status: 400 });
    }
  }
  const serviceAreaError = await checkServiceAddress({ address, city, state, zip });
  if (serviceAreaError) return Response.json({ error: serviceAreaError.error }, { status: serviceAreaError.status });

  const providedQuantities = body.quantities && typeof body.quantities === "object"
    ? body.quantities as Record<string, unknown>
    : {};
  // Backward compatibility for the already-live CARPET199 client while all
  // public pages migrate to the structured unified checkout payload.
  if (providedQuantities.carpet_rooms == null && Number(body.areas) > 0) {
    providedQuantities.carpet_rooms = body.areas;
  }

  let pricing;
  try {
    pricing = calculateCheckout({
      orderMode: body.orderMode,
      promotionCode,
      quantities: providedQuantities,
      treatments: body.treatments
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The order could not be priced." }, { status: 400 });
  }

  // Browser totals are deliberately ignored. The server-calculated amount is
  // the only amount that can create a DCA Pro job or Clover deposit link.
  const totalCents = pricing.totalCents;
  const depositCents = pricing.depositCents;
  const moveTurnover = MOVE_TURNOVER_CODES.has(promotionCode);

  let photos;
  try {
    photos = photoReference(body.propertyPhotoToken, body.propertyPhotoRef);
    if (photos && !propertyPhotosEnabled(_context)) throw new Error("Photos are only supported on the live DCA website.");
    if (photos && photos.requestRef !== bookingRef) throw new Error("Photos do not match the booking reference.");
  } catch {
    return Response.json({error:"Photos could not be verified. Please remove and reselect the photos or continue without them."},{status:400});
  }
  async function attachPhotos(leadId: number, attachedPhone: unknown, attachedEmail: unknown) {
    if (!photos) return null;
    if (contactBinding(attachedPhone, attachedEmail) !== contactBinding(phone, email)) return Response.json({error:"Photos do not match this booking contact."},{status:400});
    try {
      await claimPropertyPhotos(photos,{leadId,phone:attachedPhone,email:attachedEmail});
      return null;
    } catch {
      // No payment link is generated until selected photos are linked. The
      // same booking reference is retryable or customers can remove photos.
      return Response.json({error:"We could not attach the selected photos. Retry or remove them and continue without photos."},{status:503});
    }
  }
  const [existing] = await db
    .select({ id: leads.id, jobId: leads.jobId, customerId: leads.customerId, phone:leads.phone, email:leads.email })
    .from(leads)
    .where(and(eq(leads.source, "website"), eq(leads.sourceRef, bookingRef)))
    .limit(1);

  if (existing?.jobId && existing.customerId) {
    const photoError = await attachPhotos(existing.id, existing.phone, existing.email);
    if (photoError) return photoError;
    // Honor the original job amount when someone retries a move checkout
    // after a catalog change, not the newly published price.
    const bookedMove = moveTurnover ? (await db.select({ priceCents: jobs.priceCents })
      .from(jobs).where(eq(jobs.id, existing.jobId)).limit(1))[0] : null;
    const originalTotal = bookedMove?.priceCents ?? totalCents;
    const originalDeposit = moveTurnover ? Math.ceil(originalTotal * 0.20) : depositCents;
    const payment = await ensureVoicePaymentLink({
      jobId: existing.jobId,
      customerId: existing.customerId,
      amountCents: originalDeposit
    });
    return Response.json({
      ok: true,
      duplicate: true,
      leadId: existing.id,
      jobId: existing.jobId,
      totalCents: originalTotal,
      depositCents: originalDeposit,
      serverPriced: true,
      paymentUrl: voicePaymentUrl(payment.token)
    });
  }

  const scopeError = turnoverScopeError(promotionCode, body.moveScope);
  if (scopeError) return Response.json({ error: scopeError }, { status: 400 });
  const submittedScope = moveTurnover ? body.moveScope as Record<string, unknown> : null;
  const moveScope = submittedScope ? {
    bedrooms: Number(submittedScope.bedrooms), bathrooms: Number(submittedScope.bathrooms),
    squareFootage: Number(submittedScope.squareFootage), carpetedAreas: Number(submittedScope.carpetedAreas),
    condition: String(submittedScope.condition), propertyReady: "Yes", extras: "No",
    moveType: String(submittedScope.moveType)
  } : null;
  const scopeNotes = moveScope ? `Small vacant unit: ${moveScope.moveType}; ${moveScope.bedrooms} bedroom(s), ${moveScope.bathrooms} bathroom(s), ${moveScope.squareFootage} sq. ft., ${moveScope.carpetedAreas} carpeted area(s), ${moveScope.condition} condition; vacant/ready confirmed, no extra work requested.` : "";

  const campaign = clean(
    attribution.utm_campaign || (pricing.promotionCode ? pricing.promotionCode.toLowerCase() : "direct-web-booking"),
    120
  );

  const intake = await ingestLead({
    source: "website",
    sourceRef: bookingRef,
    formName: "paid-web-booking",
    campaign,
    status: "new",
    customerName,
    email,
    phone,
    address,
    city,
    state,
    zip,
    contactMethod: "Website",
    service: pricing.serviceName,
    serviceDetail: `${pricing.serviceDetail}; server-priced checkout`,
    promotionCode: pricing.promotionCode || undefined,
    promotionName: pricing.promotionCode ? pricing.serviceName : undefined,
    quantities: moveScope ? { ...pricing.quantities, bedrooms: Number(moveScope.bedrooms), bathrooms: Number(moveScope.bathrooms), approximate_square_footage: Number(moveScope.squareFootage), carpeted_areas: Number(moveScope.carpetedAreas), move_packages: 1 } : pricing.quantities,
    subtotalCents: totalCents,
    totalCents,
    requestedDate: preferredDate || null,
    requestedTime: preferredTime || null,
    customerNotes: [scopeNotes, customerNotes || `Website booking. 20% deposit of $${(depositCents / 100).toFixed(2)} required before appointment confirmation.`].filter(Boolean).join(" "),
    raw: {
      channel: "website",
      bookingRef,
      attribution,
      depositPercent: 20,
      serverPriced: true,
      orderMode: clean(body.orderMode, 20) || (pricing.promotionCode ? "special" : "general"),
      checkoutQuantities: pricing.quantities,
      checkoutTreatments: pricing.treatments,
      ...(moveScope ? { moveScope } : {})
    }
  });

  if (!intake.customer) {
    return Response.json({ error: "The booking could not be attached to a customer record." }, { status: 500 });
  }

  const photoError = await attachPhotos(intake.lead.id, intake.lead.phone, intake.lead.email);
  if (photoError) return photoError;

  if (intake.lead.jobId) {
    const payment = await ensureVoicePaymentLink({
      jobId: intake.lead.jobId,
      customerId: intake.customer.id,
      amountCents: depositCents
    });
    return Response.json({
      ok: true,
      duplicate: true,
      leadId: intake.lead.id,
      jobId: intake.lead.jobId,
      totalCents,
      depositCents,
      serverPriced: true,
      paymentUrl: voicePaymentUrl(payment.token)
    });
  }

  const [job] = await db
    .insert(jobs)
    .values({
      customerId: intake.customer.id,
      serviceType: pricing.serviceName,
      status: "scheduled",
      priceCents: totalCents,
      scheduledFor: null,
      durationMinutes: pricing.promotionCode?.startsWith("CARPET") ? 120 : 180,
      source: "website",
      bookedBy: null,
      address,
      notes: `Server-priced website appointment hold pending 20% deposit. Preferred date: ${preferredDate || "not selected"}; preferred arrival: ${preferredTime || "no preference"}. Booking ref ${bookingRef}. ${pricing.serviceDetail} ${scopeNotes}`
    })
    .returning({ id: jobs.id });

  if (pricing.lineItems?.length) {
    await db.insert(jobItems).values(pricing.lineItems.map(item => ({ ...item, jobId: job.id })));
  }

  await db.update(leads).set({ jobId: job.id, status: "scheduled", updatedAt: new Date() }).where(eq(leads.id, intake.lead.id));
  await db.insert(jobEvents).values({
    jobId: job.id,
    kind: "created",
    message: `Server-priced website booking held pending $${(depositCents / 100).toFixed(2)} deposit${pricing.promotionCode ? `; ${pricing.promotionCode}` : ""}`
  });
  await db.insert(leadEvents).values({
    leadId: intake.lead.id,
    kind: "converted",
    message: `Website request converted to job #${job.id}; server-calculated total $${(totalCents / 100).toFixed(2)}; deposit pending`
  });
  await db.update(customers).set({ lastActivityAt: new Date() }).where(eq(customers.id, intake.customer.id));

  const payment = await ensureVoicePaymentLink({
    jobId: job.id,
    customerId: intake.customer.id,
    amountCents: depositCents
  });

  return Response.json({
    ok: true,
    duplicate: false,
    leadId: intake.lead.id,
    jobId: job.id,
    totalCents,
    depositCents,
    serverPriced: true,
    paymentUrl: voicePaymentUrl(payment.token)
  });
};

export const config: Config = {
  path: "/api/web-booking-deposit",
  method: "POST"
};
