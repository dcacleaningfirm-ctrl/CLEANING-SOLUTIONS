export function settings(env) {
  const mode = env.CEO_HERO_MODE;
  const since = new Date(env.CEO_HERO_START_AT || "");
  const testId = Number(env.CEO_HERO_TEST_JOB_ID);
  if (!["test", "live"].includes(mode) || !Number.isFinite(+since) ||
      !Number.isSafeInteger(testId) || testId < 1 || !env.CEO_HERO_SECRET) return null;
  let url;
  try { url = new URL(env.CEO_HERO_WEBHOOK_URL); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return { mode, since, testId, url, secret: env.CEO_HERO_SECRET };
}

export function payload(config, job, customer) {
  const test = config.mode === "test";
  if (test !== (job.id === config.testId) || job.status !== "completed" ||
      !job.completedAt || job.completedAt < config.since) return null;
  const base = { event_id: "dca-job-" + job.id + "-complete", job_id: String(job.id),
    completed_at: job.completedAt.toISOString(), secret: config.secret, test };
  if (test) return { ...base, first_name: "Test", email: "info@dcacleaningsolutions.com", service: "Integration test" };
  const first_name = customer.name?.trim().split(/\s+/)[0];
  if (!first_name) return null;
  const digits = (customer.phone || "").replace(/[()\s.+-]/g, "");
  const mobile = /^1?[2-9]\d{9}$/.test(digits) ? "+1" + digits.slice(-10) : null;
  const sms = customer.smsConsentStatus === "granted" && !customer.smsOptedOutAt && mobile;
  const email = ["granted","opted_in"].includes(customer.emailConsentStatus) && !customer.emailOptedOutAt && customer.email?.trim();
  if (!sms && !email) return null;
  return { ...base, first_name, service: job.serviceType, ...(sms && { phone: sms }), ...(email && { email }) };
}

export async function deliver(config, body, send = fetch) {
  const response = await send(config.url, { method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000) });
  return response.ok;
}
