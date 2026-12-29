// Schema for the DCA Pro Manager app.
//
// These tables were created by the migrations in netlify/database/migrations and
// already hold live data. The definitions below mirror that applied schema
// exactly — column names, defaults and index names included — so no new
// migration is generated for existing tables.
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex
} from "drizzle-orm/pg-core";

export const customers = pgTable(
  "customers",
  {
    id: serial().primaryKey(),
    name: text().notNull(),
    email: text(),
    phone: text(),
    address: text(),
    city: text(),
    state: text(),
    zip: text(),
    notes: text(),
    latitude: doublePrecision(),
    longitude: doublePrecision(),
    placeId: text("place_id"),
    formattedAddress: text("formatted_address"),
    customerType: text("customer_type").notNull().default("residential"),
    representativeName: text("representative_name"),
    representativeEmail: text("representative_email"),
    representativePhone: text("representative_phone"),
    // A second number to try when the main one does not answer. Common on
    // imported lists, where a household gives both a mobile and a landline.
    altPhone: text("alt_phone"),
    // Where the account came from — "Google", "Referral", a campaign name. Kept
    // as free text because every list the office buys spells it differently.
    leadSource: text("lead_source"),
    // The work this account was originally interested in, as the source list
    // recorded it. Purely descriptive; booked work still lives on jobs.
    service: text(),
    cloverCustomerId: text("clover_customer_id"),
    // How the account stands with the Clover customer directory: "synced" once
    // Clover holds a matching record, "pending" while a sync is owed, "error"
    // when the last attempt failed. The reason for a failure is kept next to it
    // so the office can read it rather than guess, and so a retry has something
    // to show for itself.
    cloverSyncStatus: text("clover_sync_status"),
    cloverSyncedAt: timestamp("clover_synced_at"),
    cloverSyncError: text("clover_sync_error"),
    // The last time anything happened on this account — a new request came in,
    // a job was booked from one. Kept on the customer rather than worked out
    // from the jobs table so a lead that has not become a job yet still counts
    // as activity, which is exactly the case the office cares about.
    lastActivityAt: timestamp("last_activity_at"),

    // --- Marketing consent ------------------------------------------------
    // Whether this household may be sent promotional messages, held per
    // channel because the two are not the same promise. A text message is
    // expressly agreed to; an email is sent on the strength of an existing
    // relationship and stopped the moment somebody says stop.
    //
    // "unknown" is the honest default for every account already on file: no
    // migration can invent a conversation that never happened, so nothing is
    // treated as consented until somebody records where the consent came from.
    // granted | denied | unknown
    smsConsentStatus: text("sms_consent_status").notNull().default("unknown"),
    // Where the agreement came from, in words the office could defend: "Booking
    // form 12 Aug 2026", "Signed work order #1841", "Asked on the phone".
    // The five recorded sources are Website Form, Booking Form, Written, Verbal
    // and Other; free text recorded before that list existed is left alone.
    smsConsentSource: text("sms_consent_source"),
    smsConsentAt: timestamp("sms_consent_at"),
    // Which member of staff recorded it, kept on the account as well as in the
    // consent trail so the record itself answers "who wrote this down". Null
    // when the customer did it themselves, by ticking the box on a form or
    // texting STOP.
    smsConsentBy: integer("sms_consent_by").references(() => employees.id),
    smsConsentByName: text("sms_consent_by_name"),
    // Set the moment a STOP arrives, and never cleared by anything except the
    // customer starting again themselves. Its presence overrides consent.
    smsOptedOutAt: timestamp("sms_opted_out_at"),
    emailConsentStatus: text("email_consent_status").notNull().default("unknown"),
    emailConsentSource: text("email_consent_source"),
    emailConsentAt: timestamp("email_consent_at"),
    emailOptedOutAt: timestamp("email_opted_out_at"),

    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("customers_name_idx").on(table.name),
    // The audience screen counts and segments on these on every load.
    index("customers_sms_consent_idx").on(table.smsConsentStatus),
    index("customers_email_consent_idx").on(table.emailConsentStatus),
    index("customers_zip_idx").on(table.zip),
    index("customers_type_idx").on(table.customerType)
  ]
);

// The consent trail: every time marketing permission was given, withdrawn, or
// recorded from a STOP. Append-only, so "when did they agree, and how do we
// know" has an answer that does not depend on the current state of the customer
// row. This is the record that has to exist before a single bulk text goes out.
export const marketingConsentEvents = pgTable(
  "marketing_consent_events",
  {
    id: serial().primaryKey(),
    // Nullable: a STOP can arrive from a number that is not on any account, and
    // it still has to be honoured and recorded.
    customerId: integer("customer_id").references(() => customers.id),
    // sms | email
    channel: text().notNull(),
    // granted | opted_out | opted_in | denied | not_asked
    action: text().notNull(),
    // The status the account was left in: granted | denied | unknown
    status: text().notNull(),
    // Free text describing where it came from. Required for a grant.
    source: text(),
    detail: text(),
    // The number or address it applies to, normalised.
    address: text(),
    // Who recorded it. Null when the customer did it themselves, by texting
    // STOP or following an unsubscribe link.
    actorEmployeeId: integer("actor_employee_id").references(() => employees.id),
    actorName: text("actor_name"),
    ip: text(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("marketing_consent_customer_idx").on(table.customerId),
    index("marketing_consent_created_idx").on(table.createdAt),
    index("marketing_consent_channel_idx").on(table.channel)
  ]
);

// The suppression list, keyed by the number or address itself rather than by
// customer. A STOP has to stick even when the person who sent it is on three
// accounts, on none, or is added to the database again tomorrow by an import —
// so this is the list every send checks last, after everything else has said
// yes.
export const marketingSuppressions = pgTable(
  "marketing_suppressions",
  {
    id: serial().primaryKey(),
    // sms | email
    channel: text().notNull(),
    // E.164 for a number, lower-cased for an address.
    address: text().notNull(),
    // opted_out | complaint | bounced | manual
    reason: text().notNull().default("opted_out"),
    source: text(),
    customerId: integer("customer_id").references(() => customers.id),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    uniqueIndex("marketing_suppressions_address_idx").on(table.channel, table.address)
  ]
);

// A promotion the office sends out: what it says, who it goes to, and where it
// got to. The audience is stored as the filter that produced it rather than as
// a frozen list of people, so the count on screen and the count that is sent to
// are produced by the same code.
export const campaigns = pgTable(
  "campaigns",
  {
    id: serial().primaryKey(),
    name: text().notNull(),
    promotionTitle: text("promotion_title"),
    smsBody: text("sms_body"),
    emailSubject: text("email_subject"),
    emailBody: text("email_body"),
    // Where the customer is sent — the existing promotions or booking page.
    promotionUrl: text("promotion_url"),
    promoCode: text("promo_code"),
    expiresAt: timestamp("expires_at"),
    smsEnabled: boolean("sms_enabled").notNull().default(false),
    emailEnabled: boolean("email_enabled").notNull().default(false),
    // The audience filter, exactly as the builder set it.
    audience: jsonb(),
    // draft | scheduled | sending | sent | cancelled
    status: text().notNull().default("draft"),
    scheduledFor: timestamp("scheduled_for"),
    // What the count was when it was queued, so the history reads the same a
    // year later even though the database has moved on.
    audienceSize: integer("audience_size").notNull().default(0),
    createdBy: integer("created_by").references(() => employees.id),
    createdByName: text("created_by_name"),
    queuedAt: timestamp("queued_at"),
    startedAt: timestamp("started_at"),
    sentAt: timestamp("sent_at"),
    cancelledAt: timestamp("cancelled_at"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow()
  },
  (table) => [
    index("campaigns_status_idx").on(table.status),
    index("campaigns_scheduled_idx").on(table.scheduledFor)
  ]
);

// One row per message: this campaign, this customer, this channel. Every stage
// the message passes through is stamped here, so a campaign's numbers are read
// off the same rows that did the sending rather than kept in a counter that can
// drift away from them.
export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    id: serial().primaryKey(),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    customerId: integer("customer_id").references(() => customers.id),
    // sms | email
    channel: text().notNull(),
    // The number or address the message was actually addressed to, kept so a
    // later correction to the account does not rewrite history.
    address: text().notNull(),
    // The random string that identifies this message in a link. It is what a
    // click and an unsubscribe come back on, so it is unguessable and carries
    // no customer detail in itself.
    token: text().notNull(),
    // queued | sent | delivered | failed | suppressed | cancelled
    status: text().notNull().default("queued"),
    error: text(),
    provider: text(),
    providerRef: text("provider_ref"),
    attempts: integer().notNull().default(0),
    queuedAt: timestamp("queued_at").defaultNow(),
    sentAt: timestamp("sent_at"),
    deliveredAt: timestamp("delivered_at"),
    failedAt: timestamp("failed_at"),
    clickedAt: timestamp("clicked_at"),
    clickCount: integer("click_count").notNull().default(0),
    optedOutAt: timestamp("opted_out_at"),
    // The booking this message led to, and what it was worth.
    bookedAt: timestamp("booked_at"),
    jobId: integer("job_id").references(() => jobs.id),
    revenueCents: integer("revenue_cents").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow()
  },
  (table) => [
    uniqueIndex("campaign_recipients_token_idx").on(table.token),
    uniqueIndex("campaign_recipients_unique_idx").on(
      table.campaignId,
      table.channel,
      table.address
    ),
    index("campaign_recipients_campaign_idx").on(table.campaignId),
    index("campaign_recipients_status_idx").on(table.status),
    index("campaign_recipients_customer_idx").on(table.customerId)
  ]
);

// The timestamped trail behind those columns: queued, sent, delivered, failed,
// clicked, booked, opted out. The columns above are the current state; this is
// the sequence that produced it.
export const campaignEvents = pgTable(
  "campaign_events",
  {
    id: serial().primaryKey(),
    campaignId: integer("campaign_id")
      .notNull()
      .references(() => campaigns.id),
    recipientId: integer("recipient_id").references(() => campaignRecipients.id),
    customerId: integer("customer_id").references(() => customers.id),
    channel: text(),
    // queued | sent | delivered | failed | clicked | booked | opted_out |
    // suppressed | cancelled | test
    kind: text().notNull(),
    detail: text(),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("campaign_events_campaign_idx").on(table.campaignId),
    index("campaign_events_recipient_idx").on(table.recipientId),
    index("campaign_events_kind_idx").on(table.kind)
  ]
);

export const employees = pgTable("employees", {
  id: serial().primaryKey(),
  name: text().notNull(),
  email: text().unique(),
  phone: text(),
  role: text().notNull().default("technician"),
  pinHash: text("pin_hash"),
  pinSalt: text("pin_salt"),
  active: boolean().notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  // Login-code state. The code itself is never stored — only the scrypt hash
  // above — so these columns describe the code's lifecycle, not its value.
  //
  // mustChangePin marks a code that was issued by somebody else (a temporary
  // one handed to a new account). The account can sign in with it but can do
  // nothing else until it has been replaced with a code only they know.
  mustChangePin: boolean("must_change_pin").notNull().default(false),
  pinUpdatedAt: timestamp("pin_updated_at"),
  // Repeated wrong codes park the account for a cooling-off period rather than
  // letting a guesser keep trying.
  failedPinAttempts: integer("failed_pin_attempts").notNull().default(0),
  lastFailedPinAt: timestamp("last_failed_pin_at"),
  lockedUntil: timestamp("locked_until"),
  lastLoginAt: timestamp("last_login_at"),
  createdByEmployeeId: integer("created_by_employee_id")
});

// The security audit log: who signed in, who failed, whose code was reset and
// who changed a role. Append-only in practice — nothing in the app updates or
// deletes a row — so it stays a faithful record of how access moved around.
export const securityEvents = pgTable(
  "security_events",
  {
    id: serial().primaryKey(),
    // What happened. Free text rather than an enum so a new kind of event can
    // be recorded without a migration; the constants live in lib/security-log.
    event: text().notNull(),
    // The account the event is about, and the account that caused it. They are
    // the same for a sign-in and different for a code reset. Both are kept as
    // plain ids with the name copied alongside, so the log still reads
    // correctly after an employee row is renamed.
    employeeId: integer("employee_id").references(() => employees.id),
    employeeName: text("employee_name"),
    employeeRole: text("employee_role"),
    actorEmployeeId: integer("actor_employee_id").references(() => employees.id),
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    // A short human-readable note. Never contains code material.
    detail: text(),
    outcome: text(),
    ip: text(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("security_events_created_idx").on(table.createdAt),
    index("security_events_employee_idx").on(table.employeeId),
    index("security_events_event_idx").on(table.event),
    index("security_events_ip_idx").on(table.ip)
  ]
);

export const jobs = pgTable(
  "jobs",
  {
    id: serial().primaryKey(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    assignedTo: integer("assigned_to").references(() => employees.id),
    serviceType: text("service_type").notNull(),
    status: text().notNull().default("scheduled"),
    priceCents: integer("price_cents").notNull().default(0),
    scheduledFor: timestamp("scheduled_for"),
    // How long the appointment is expected to hold the crew for. Used to work
    // out whether a new booking overlaps one that is already on the calendar.
    durationMinutes: integer("duration_minutes").notNull().default(120),
    // Where the booking came from: "phone" for anything the call center takes,
    // "website" for the older rows and anything the estimate form creates.
    source: text().notNull().default("website"),
    // The crew member who took the call, kept separate from assigned_to (the
    // technician who does the work).
    bookedBy: integer("booked_by").references(() => employees.id),
    address: text(),
    // The stop as it goes on the map: the coordinates Google verified when the
    // address was picked. A job keeps its own copy because the crew is sent to
    // the address on the appointment, which is not always the address on the
    // account.
    latitude: doublePrecision(),
    longitude: doublePrecision(),
    placeId: text("place_id"),
    formattedAddress: text("formatted_address"),
    notes: text(),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("jobs_status_idx").on(table.status),
    index("jobs_assigned_idx").on(table.assignedTo),
    index("jobs_scheduled_idx").on(table.scheduledFor)
  ]
);

export const vendorOrders = pgTable("vendor_orders", {
  id: serial().primaryKey(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  jobId: integer("job_id").references(() => jobs.id),
  reference: text().notNull(),
  serviceAddress: text("service_address").notNull(),
  details: text().notNull(),
  status: text().notNull().default("received"),
  receivedAt: timestamp("received_at").notNull().defaultNow(),
  scheduledAt: timestamp("scheduled_at"),
  completedAt: timestamp("completed_at"),
  quotedCents: integer("quoted_cents").notNull().default(0),
  invoicedCents: integer("invoiced_cents").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow()
}, (t) => [index("vendor_orders_customer_idx").on(t.customerId), index("vendor_orders_job_idx").on(t.jobId)]);

export const commercialPhotos = pgTable("commercial_photos", {
  id: serial().primaryKey(),
  orderId: integer("order_id").references(() => vendorOrders.id),
  jobId: integer("job_id").references(() => jobs.id),
  storageKey: text("storage_key").notNull(),
  sendableKey: text("sendable_key").notNull(),
  contentType: text("content_type").notNull(),
  caption: text().notNull().default(""),
  includeWithInvoice: boolean("include_with_invoice").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow()
}, (t) => [index("commercial_photos_order_idx").on(t.orderId), index("commercial_photos_job_idx").on(t.jobId)]);

export const commercialInvoices = pgTable("commercial_invoices", {
  id: serial().primaryKey(),
  orderId: integer("order_id").references(() => vendorOrders.id),
  jobId: integer("job_id").references(() => jobs.id),
  documentKey: text("document_key").notNull(),
  snapshot: jsonb().notNull(),
  status: text().notNull().default("draft"),
  recipient: text().notNull(),
  accessHash: text("access_hash").notNull(),
  accessExpiresAt: timestamp("access_expires_at").notNull(),
  providerRef: text("provider_ref"),
  error: text(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  sentAt: timestamp("sent_at")
}, (t) => [index("commercial_invoices_order_idx").on(t.orderId), index("commercial_invoices_job_idx").on(t.jobId), uniqueIndex("commercial_invoices_access_hash_idx").on(t.accessHash)]);

// One row per line item on a job: the booked service plus any add-ons.
export const jobItems = pgTable(
  "job_items",
  {
    id: serial().primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    kind: text().notNull().default("service"),
    label: text().notNull(),
    detail: text(),
    quantity: integer().notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    amountCents: integer("amount_cents").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [index("job_items_job_idx").on(table.jobId)]
);

// Append-only activity trail for a job (created, status changes, crew notes).
export const jobEvents = pgTable(
  "job_events",
  {
    id: serial().primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    employeeId: integer("employee_id").references(() => employees.id),
    kind: text().notNull().default("note"),
    message: text().notNull(),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [index("job_events_job_idx").on(table.jobId)]
);

export const payments = pgTable(
  "payments",
  {
    id: serial().primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    amountCents: integer("amount_cents").notNull(),
    provider: text().notNull().default("clover"),
    providerRef: text("provider_ref"),
    status: text().notNull().default("paid"),
    // How the money actually arrived: a card run through Clover, or one of the
    // ways a crew member gets paid at the door — cash, a check, a bank
    // transfer, a phone app. Existing rows were all Clover card charges, which
    // is why "card" is the default.
    method: text().notNull().default("card"),
    // Whatever identifies the payment outside this app: a check number, the
    // last four digits, a Zelle or Cash App confirmation code.
    reference: text(),
    note: text(),
    // The crew member who took the money. Null for anything collected by the
    // customer themselves through the public checkout.
    receivedBy: integer("received_by").references(() => employees.id),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [index("payments_job_idx").on(table.jobId)]
);

// Every confirmation, receipt and reminder the office sends a customer, kept so
// the job's history shows exactly what the customer was told and when — and so
// a failed send is visible rather than silently lost.
export const notifications = pgTable(
  "notifications",
  {
    id: serial().primaryKey(),
    jobId: integer("job_id").references(() => jobs.id),
    customerId: integer("customer_id").references(() => customers.id),
    // booking_confirmation | payment_receipt | reminder
    kind: text().notNull().default("booking_confirmation"),
    // email | sms
    channel: text().notNull(),
    recipient: text().notNull(),
    subject: text(),
    body: text().notNull(),
    // sent | failed
    status: text().notNull().default("sent"),
    provider: text(),
    providerRef: text("provider_ref"),
    error: text(),
    sentBy: integer("sent_by").references(() => employees.id),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("notifications_job_idx").on(table.jobId),
    index("notifications_customer_idx").on(table.customerId)
  ]
);

// One row per request that reaches the office from anywhere outside it: the
// website booking form today, and the advertising profiles, directories and
// call sheets that will be connected to the same intake later.
//
// A lead is deliberately NOT a customer and NOT a job. The customer is the
// household, and it is matched or created once (see lib/lead-intake.ts); the
// job is the appointment, and it only exists once somebody schedules it. This
// table is the request itself — what was asked for, what it was quoted at, and
// where the office has got to with it — so one household can send in five
// requests over two years without any of them overwriting each other.
//
// Everything the source sent is copied onto the row as well as into `raw`.
// That is on purpose: a request must still read correctly a year later even
// after the customer's phone number, address or name has been corrected on the
// account, because what the office is looking at is what was submitted.
export const leads = pgTable(
  "leads",
  {
    id: serial().primaryKey(),
    // The account this request belongs to. Nullable so a request that arrives
    // too damaged to identify a household is still kept rather than dropped.
    customerId: integer("customer_id").references(() => customers.id),
    // Set when the request is turned into a booked appointment.
    jobId: integer("job_id").references(() => jobs.id),

    // --- Lead tracking ---------------------------------------------------
    // Where it came from, as a stable key: website, google_business, goodzer,
    // nextdoor, phone, manual, other. See LEAD_SOURCES in lib/lead-intake.ts.
    source: text().notNull().default("website"),
    // The source's own identifier for this submission — the Netlify submission
    // id for a website booking. What makes the import idempotent: the same
    // submission delivered twice updates one row instead of making two.
    sourceRef: text("source_ref"),
    // Which form or listing it came through, for sources that have more than
    // one ("quick-estimate").
    formName: text("form_name"),
    campaign: text(),
    // new | contacted | estimate_sent | scheduled | completed | lost
    status: text().notNull().default("new"),
    assignedTo: integer("assigned_to").references(() => employees.id),
    // The next promised touch and the most recent confirmed customer contact.
    // Kept on the lead so the queue can sort and alert without interpreting
    // free-text notes. A null follow-up means no reminder is currently set.
    nextFollowUpAt: timestamp("next_follow_up_at"),
    lastContactedAt: timestamp("last_contacted_at"),

    // --- What the customer sent -------------------------------------------
    customerName: text("customer_name").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    phone: text(),
    email: text(),
    address: text(),
    city: text(),
    state: text(),
    zip: text(),
    contactMethod: text("contact_method"),

    // --- What they asked for ----------------------------------------------
    service: text(),
    // The priced line items exactly as the site showed them, so the office can
    // read back the estimate the customer saw.
    serviceDetail: text("service_detail"),
    promotionCode: text("promotion_code"),
    promotionName: text("promotion_name"),
    // Areas, HVAC units, vents, returns, sofas — whatever the source counted,
    // kept as a labelled set rather than a column each, so a new source that
    // counts something new needs no migration.
    quantities: jsonb(),
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull().default(0),
    // The date and time window asked for, held as the customer expressed them
    // ("2026-08-20", "Morning 8am–11am"). Nothing is on the calendar until the
    // office schedules it, so these are not appointment times.
    requestedDate: text("requested_date"),
    requestedTime: text("requested_time"),
    customerNotes: text("customer_notes"),

    // Everything the source sent, untouched. The safety net for a field this
    // schema does not have a column for yet.
    raw: jsonb(),
    submittedAt: timestamp("submitted_at").defaultNow(),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow()
  },
  (table) => [
    index("leads_status_idx").on(table.status),
    index("leads_follow_up_idx").on(table.nextFollowUpAt),
    index("leads_source_idx").on(table.source),
    index("leads_customer_idx").on(table.customerId),
    index("leads_submitted_idx").on(table.submittedAt),
    index("leads_source_ref_idx").on(table.source, table.sourceRef)
  ]
);

// The trail on a request: imported, called back, status changed, note added.
export const leadEvents = pgTable(
  "lead_events",
  {
    id: serial().primaryKey(),
    leadId: integer("lead_id")
      .notNull()
      .references(() => leads.id),
    employeeId: integer("employee_id").references(() => employees.id),
    // imported | status | note | converted | customer | consent
    kind: text().notNull().default("note"),
    message: text().notNull(),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [index("lead_events_lead_idx").on(table.leadId)]
);

// A request that reached the site but could not be filed. The submission
// itself is never at risk — Netlify keeps its own copy of every form
// submission — so this table exists to make the failure visible and the import
// repeatable: the payload is kept verbatim and the office can retry it.
export const intakeFailures = pgTable(
  "intake_failures",
  {
    id: serial().primaryKey(),
    source: text().notNull().default("website"),
    sourceRef: text("source_ref"),
    formName: text("form_name"),
    payload: jsonb().notNull(),
    error: text().notNull(),
    attempts: integer().notNull().default(1),
    // open | resolved
    status: text().notNull().default("open"),
    // The lead a successful retry produced, so a resolved failure can be
    // followed through to the request it became.
    leadId: integer("lead_id").references(() => leads.id),
    lastAttemptAt: timestamp("last_attempt_at").defaultNow(),
    resolvedAt: timestamp("resolved_at"),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [index("intake_failures_status_idx").on(table.status)]
);

// --- Service history ------------------------------------------------------
// What was actually done at a house, written by whoever did it or by the
// office afterwards. A job is the appointment; this is the record of the work,
// which is why it is a table of its own rather than more columns on jobs:
//
//  * the office holds history for houses cleaned long before this app existed,
//    so a note has to be able to stand without a job to hang on,
//  * one visit can be described in several passes — the crew leaves the detail,
//    the office adds the invoice reference later,
//  * and marketing reads this table to decide who has had ducts done and who
//    has not, which needs the detail per service and not per appointment.
//
// Nothing here is ever deleted. A correction is an edit with its own trail in
// service_note_events, so what the customer was told stays readable.
export const serviceNotes = pgTable(
  "service_notes",
  {
    id: serial().primaryKey(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    // The appointment this describes, when there is one. Null for work done
    // before the app, or for a visit nobody put on the calendar.
    jobId: integer("job_id").references(() => jobs.id),

    // The day the work happened, as a plain date — a crew member writing up
    // last Thursday's visit should not have to invent a time of day, and the
    // month a house was last cleaned is what marketing counts by.
    serviceDate: text("service_date").notNull(),
    // What was done, in the office's own words ("Carpet cleaning — 3 rooms and
    // a hallway"). Free text on purpose; the searchable classification is
    // carried by the detail columns below.
    servicePerformed: text("service_performed").notNull(),

    // Who did it. The employee row when it was one of the crew, and the name
    // as text as well so a note still reads correctly after somebody leaves.
    technicianId: integer("technician_id").references(() => employees.id),
    technicianName: text("technician_name"),

    // What the customer paid for this visit, in cents. Null when the figure is
    // not known — an imported note often has the work but not the money. Only
    // served to roles that may see money at all.
    amountCents: integer("amount_cents"),

    // --- What was cleaned -------------------------------------------------
    // Each of these is the detail for one kind of work. A filled column is
    // what makes a customer a past carpet customer or a past duct customer, so
    // they are separate columns rather than one blob.
    roomsCleaned: text("rooms_cleaned"),
    carpetDetail: text("carpet_detail"),
    upholsteryDetail: text("upholstery_detail"),
    airDuctDetail: text("air_duct_detail"),
    moveDetail: text("move_detail"),
    petTreatmentDetail: text("pet_treatment_detail"),
    stainNotes: text("stain_notes"),
    chemicalsUsed: text("chemicals_used"),

    // --- What to remember next time ---------------------------------------
    customerRequests: text("customer_requests"),
    technicianNotes: text("technician_notes"),
    recommendedMaintenance: text("recommended_maintenance"),
    // The date the house should be seen again, as a plain date. What the
    // follow-up segments count from.
    nextServiceDate: text("next_service_date"),

    // The promotion this visit was booked on, if any. Kept as the published
    // code and name so it lines up with the promotion pages and with leads.
    promotionCode: text("promotion_code"),
    promotionName: text("promotion_name"),
    // The office's own reference for the paperwork — an invoice or receipt
    // number — when there is one.
    invoiceRef: text("invoice_ref"),

    // --- Audit ------------------------------------------------------------
    createdBy: integer("created_by").references(() => employees.id),
    createdByName: text("created_by_name"),
    updatedBy: integer("updated_by").references(() => employees.id),
    updatedByName: text("updated_by_name"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow()
  },
  (table) => [
    index("service_notes_customer_idx").on(table.customerId),
    index("service_notes_job_idx").on(table.jobId),
    index("service_notes_date_idx").on(table.serviceDate),
    index("service_notes_next_idx").on(table.nextServiceDate)
  ]
);

// The trail on a service note: who wrote it, who changed it, and what changed.
// Append-only, so an edit never hides what the note said before.
export const serviceNoteEvents = pgTable(
  "service_note_events",
  {
    id: serial().primaryKey(),
    serviceNoteId: integer("service_note_id")
      .notNull()
      .references(() => serviceNotes.id),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    employeeId: integer("employee_id").references(() => employees.id),
    employeeName: text("employee_name"),
    // created | updated
    kind: text().notNull().default("created"),
    message: text().notNull(),
    // The fields this edit touched and what they held before, so a correction
    // can be read rather than guessed at.
    detail: jsonb(),
    createdAt: timestamp("created_at").defaultNow()
  },
  (table) => [
    index("service_note_events_note_idx").on(table.serviceNoteId),
    index("service_note_events_customer_idx").on(table.customerId)
  ]
);

// One row per time a customer was contacted about a promotion, whoever sent it
// and however it went out — a campaign text, a campaign email, or a call from
// the office line. campaign_recipients already records what the sending engine
// did with an address; this table is the customer-facing history the office
// reads on an account: what we offered them, when, and what came of it.
//
// The unique index on (campaign_id, customer_id, channel) is what stops the
// same household being sent the same campaign twice on the same channel. It
// only binds rows that belong to a campaign — an ad-hoc call is not a campaign
// send and is deliberately left unconstrained.
export const marketingContacts = pgTable(
  "marketing_contacts",
  {
    id: serial().primaryKey(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    // The campaign this contact belongs to. Null for a one-off approach.
    campaignId: integer("campaign_id").references(() => campaigns.id),
    // The send this row describes, when the campaign engine made one, so the
    // delivery detail can be followed through to the message itself.
    recipientId: integer("recipient_id").references(() => campaignRecipients.id),

    // What was offered. The published promotion code, its name and the page
    // the customer was pointed at — the existing promotion pages, never a copy
    // of one, so a submitted request goes through the normal lead pipeline.
    promotionCode: text("promotion_code"),
    promotionName: text("promotion_name"),
    promotionUrl: text("promotion_url"),

    // sms | email | call | voicemail | other
    channel: text().notNull().default("sms"),
    // outbound | inbound
    direction: text().notNull().default("outbound"),
    // Which system carried it, when one did.
    provider: text(),
    // The number or address it was sent from — DCA's business line for a call
    // or text made by hand. Stored as data only; nothing here dials anything.
    fromLine: text("from_line"),
    // The number or address it went to.
    address: text(),

    // Which lead source this contact belongs to, kept so a contact that came
    // out of a directory listing stays identifiable as that listing even when
    // the call itself arrived on another DCA number. Matches leads.source
    // ("website", "goodzer", "google_business", "phone", "manual").
    leadSource: text("lead_source"),
    // The other system's own identifier for the call or message, for activity
    // that is reconciled from outside this app later.
    externalRef: text("external_ref"),

    // queued | sent | delivered | failed | logged
    deliveryStatus: text("delivery_status").notNull().default("logged"),
    // What the customer said back: interested | not_interested | booked |
    // no_answer | opted_out | other. Null until somebody knows.
    response: text(),
    responseDetail: text("response_detail"),

    // What it turned into, when it turned into anything.
    leadId: integer("lead_id").references(() => leads.id),
    jobId: integer("job_id").references(() => jobs.id),
    revenueCents: integer("revenue_cents"),

    note: text(),
    contactedAt: timestamp("contacted_at").defaultNow(),
    createdBy: integer("created_by").references(() => employees.id),
    createdByName: text("created_by_name"),
    updatedBy: integer("updated_by").references(() => employees.id),
    updatedByName: text("updated_by_name"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow()
  },
  (table) => [
    index("marketing_contacts_customer_idx").on(table.customerId),
    index("marketing_contacts_campaign_idx").on(table.campaignId),
    index("marketing_contacts_contacted_idx").on(table.contactedAt),
    uniqueIndex("marketing_contacts_once_idx").on(
      table.campaignId,
      table.customerId,
      table.channel
    )
  ]
);

export const commercialOnboardingWorkspace = pgTable("commercial_onboarding_workspace", {
  id: integer().primaryKey(),
  revision: integer().notNull().default(0),
  vendors: jsonb().notNull(),
  drafts: jsonb().notNull().default([])
});

// Manually filed business messages from the existing Google Voice number.
// Kept apart from the customer directory, marketing records and leads: the
// latter have different audiences. No inbox sync, credentials, attachments,
// provider send or customer/job mutation. ID is a deterministic replay key.
export const businessVoiceMessages = pgTable(
  "business_voice_messages",
  {
    id: text().primaryKey(),
    peerPhone: text("peer_phone").notNull(),
    contactLabel: text("contact_label"),
    source: text().notNull(),
    referralSource: text("referral_source").notNull().default("unknown"),
    referralEvidence: text("referral_evidence"),
    body: text().notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    recordedBy: integer("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index("business_voice_messages_time_idx").on(table.occurredAt, table.id),
    index("business_voice_messages_peer_idx").on(table.peerPhone, table.occurredAt, table.id)
  ]
);

// Private aggregate measurement evidence, not requests, customers or jobs.
// Only a one-way event key and a fixed source label are retained. No raw ad
// click ID, call SID, browser session ID, phone number, IP, URL or referrer.
export const sourceFunnelEvents = pgTable(
  "source_funnel_events",
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    source: text().notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index("source_funnel_events_recorded_at_idx").on(table.recordedAt)
  ]
);

// Signed provider call activity is deliberately separate from confirmed leads.
export const voiceCallActivity = pgTable("voice_call_activity", {
  callSid: text("call_sid").primaryKey(),
  caller: text().notNull(),
  receivedAt: timestamp("received_at", {withTimezone:true}).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow(),
  carrierStatus: text("carrier_status").notNull().default("received"),
  durationSeconds: integer("duration_seconds"),
  route: text().notNull().default("unknown"),
  dialStatus: text("dial_status"),
  dialStage: integer("dial_stage").notNull().default(0),
  detailTurn: integer("detail_turn").notNull().default(-1),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  reviewStatus: text("review_status").notNull().default("unreviewed"),
  reviewNote: text("review_note"),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", {withTimezone:true}),
  // A signed provider arrival can be associated with one confirmed existing
  // booking after office identity/source review. No lead or job is invented.
  linkedJobId: integer("linked_job_id").references(()=>jobs.id,{onDelete:"set null"}),
  acquisitionSource: text("acquisition_source"),
  acquisitionEvidenceKind: text("acquisition_evidence_kind"),
  acquisitionEvidenceRef: text("acquisition_evidence_ref")
}, table=>[index("voice_call_activity_time_idx").on(table.receivedAt,table.callSid),uniqueIndex("voice_call_activity_linked_job_unique").on(table.linkedJobId)]);

// An independent office checklist, not a source of truth for jobs or leads.
// The primary account is deliberately bound to a specific employee ID, not
// inferred from every account with the shared Owner/Super Admin role.
export const officeTaskControl = pgTable("office_task_control", {
  singleton: integer().primaryKey(),
  primaryOwnerId: integer("primary_owner_id").notNull().references(() => employees.id)
});

export const officeTasks = pgTable("office_tasks", {
  id: serial().primaryKey(),
  sourceKey: text("source_key").notNull().unique(),
  title: text().notNull(),
  details: text().notNull().default(""),
  assigneeId: integer("assignee_id").notNull().references(() => employees.id),
  ownerOnly: boolean("owner_only").notNull().default(false),
  status: text().notNull().default("pending"),
  priority: text().notNull().default("normal"),
  dueDate: text("due_date"),
  history: jsonb().notNull().default([]),
  version: integer().notNull().default(1),
  createdBy: integer("created_by").notNull().references(() => employees.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull()
}, (table) => [index("office_tasks_assignee_status_idx").on(table.assigneeId, table.status)]);
