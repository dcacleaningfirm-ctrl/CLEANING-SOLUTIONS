// Acquisition evidence is separate from submission transport and signed carrier
// arrival. No new lead/job is created to assign a source to an existing call.
import { sql } from "drizzle-orm";
import { leads, voiceCallActivity as calls } from "../db/schema.js";

export const CHATGPT_ALIASES = ["chatgpt", "chatgpt.com", "chat gpt", "chat.openai.com", "www.chatgpt.com"];
export const isChatGPTSource = (value:unknown) => typeof value === "string" && CHATGPT_ALIASES.includes(value.trim().toLowerCase());
export const VENDOR_SOURCE_LABEL="Vendor / property management";
export const UNKNOWN_PHONE_SOURCE = "Phone call — ad source unconfirmed";
const knownVoiceSources = ["google_business","bbb","google_ads","meta","citylocal","ceohero","goodzer","nextdoor","erik_marketing","chatgpt","website","customer_referral","square","other"];
const canonicalVoice = (value:unknown) => {
  if (isChatGPTSource(value)) return "chatgpt";
  if (typeof value !== "string") return null;
  return ({"Google Maps":"google_business","Facebook":"meta","Instagram":"meta","BBB":"bbb","Referral":"customer_referral","Website":"website","LeadLove / CEOHero":"ceohero","Nextdoor":"nextdoor","Returning customer":"returning_customer"} as Record<string,string>)[value] || (knownVoiceSources.includes(value) ? value : null);
};

export function acquisitionLabel(row:{source:string;sourceRef?:string|null;raw?:unknown}) {
  const raw = (row.raw && typeof row.raw==="object" ? row.raw : {}) as any;
  if (row.source==="phone" && /^CA[a-f0-9]{32}$/i.test(row.sourceRef || "") && raw.channel === "voice" && raw.automatedAssistant===true && raw.callSid===row.sourceRef) {
    const source=canonicalVoice(raw.callerReportedSource);
    return source === "chatgpt" ? "ChatGPT" : source || UNKNOWN_PHONE_SOURCE;
  }
  if (row.source === "chatgpt" || (row.source === "website" && isChatGPTSource(raw.attribution?.utm_source || raw.utm_source))) return "ChatGPT";
  return null;
}

const aliasMatch = (field: ReturnType<typeof sql>) => sql`lower(trim(coalesce(${field},''))) in ('chatgpt','chatgpt.com','chat gpt','chat.openai.com','www.chatgpt.com')`;
const voiceSourceCondition = (kind:ReturnType<typeof sql>,ref:ReturnType<typeof sql>,source:ReturnType<typeof sql>) => sql`((${kind} in ('caller_stated','campaign_record','referral_record') and nullif(trim(${ref}),'') is not null and ${source} in ('google_business','bbb','google_ads','meta','citylocal','ceohero','goodzer','nextdoor','erik_marketing','chatgpt','website','customer_referral','square','other')) or (${source}='vendor' and ${kind}='vendor_record' and length(trim(${ref}))>=5))`;
export const verifiedGoogleVoiceRefSql = sql`${leads.sourceRef} ~ '^gv-office:[a-f0-9]{64}$' and ${leads.raw}->'googleVoiceCall'->>'provider' = 'google_voice_manual'`;
const gvSource=sql`${leads.raw}->'googleVoiceCall'->>'source'`;
export const verifiedGoogleVoiceSourceSql = sql<string>`case when (${verifiedGoogleVoiceRefSql}) and (${voiceSourceCondition(sql`${leads.raw}->'googleVoiceCall'->>'evidenceKind'`,sql`${leads.raw}->'googleVoiceCall'->>'evidenceRef'`,gvSource)}) then case when ${gvSource}='chatgpt' then 'ChatGPT' when ${gvSource}='vendor' then ${VENDOR_SOURCE_LABEL} else ${gvSource} end else ${UNKNOWN_PHONE_SOURCE} end`;

// Only reviewed genuine calls with a bounded office evidence type/ref are
// eligible. A label from the carrier or caller ID alone cannot set a source.
export const reviewedCallEvidenceSql=sql`${calls.reviewStatus}='reviewed' and ${calls.acquisitionSource} is not null`;
export const reviewedCallSourceSql=sql<string>`case when (${reviewedCallEvidenceSql}) and (${voiceSourceCondition(sql`${calls.acquisitionEvidenceKind}`,sql`${calls.acquisitionEvidenceRef}`,sql`${calls.acquisitionSource}`)}) then case when ${calls.acquisitionSource}='chatgpt' then 'ChatGPT' when ${calls.acquisitionSource}='vendor' then ${VENDOR_SOURCE_LABEL} else ${calls.acquisitionSource} end else ${UNKNOWN_PHONE_SOURCE} end`;
const confirmedCallEvidenceForLead = sql<string|null>`(select ${reviewedCallSourceSql} from voice_call_activity where (${reviewedCallEvidenceSql}) and (
  (${leads.source}='phone' and lower(${leads.sourceRef})=lower(${calls.callSid})) or
  (${leads.source} in ('phone','manual') and ${leads.jobId} is not null and ${leads.jobId}=${calls.linkedJobId})
  ) order by case when lower(${leads.sourceRef})=lower(${calls.callSid}) then 0 else 1 end limit 1)`;
const receptionistRefSql=sql`${leads.source}='phone' and ${leads.sourceRef} ~* '^CA[a-f0-9]{32}$' and ${leads.raw}->>'channel'='voice' and ${leads.raw}->>'automatedAssistant'='true' and ${leads.raw}->>'callSid'=${leads.sourceRef}`;
const callerSource=sql`${leads.raw}->>'callerReportedSource'`;
const receptionistSourceSql=sql<string>`case when ${aliasMatch(callerSource)} then 'ChatGPT' when ${callerSource}='Google Maps' then 'google_business' when ${callerSource} in ('Facebook','Instagram') then 'meta' when ${callerSource}='BBB' then 'bbb' when ${callerSource}='Referral' then 'customer_referral' when ${callerSource}='Website' then 'website' when ${callerSource}='LeadLove / CEOHero' then 'ceohero' when ${callerSource}='Nextdoor' then 'nextdoor' when ${callerSource}='Returning customer' then 'returning_customer' else ${UNKNOWN_PHONE_SOURCE} end`;
export const acquisitionBaseLabelSql=sql<string|null>`case when (${verifiedGoogleVoiceRefSql}) then ${verifiedGoogleVoiceSourceSql} when (${receptionistRefSql}) then ${receptionistSourceSql} when ${leads.source}='chatgpt' or (${leads.source}='website' and ${aliasMatch(sql`coalesce(nullif(${leads.raw}->'attribution'->>'utm_source',''),${leads.raw}->>'utm_source')`)}) then 'ChatGPT' else null end`;
export const acquisitionLabelSql=sql<string|null>`coalesce(${confirmedCallEvidenceForLead},${acquisitionBaseLabelSql})`;
export const chatgptReferralSql=sql<boolean>`(${acquisitionLabelSql}) = 'ChatGPT'`;

export const vendorReferralSql=sql<boolean>`(${acquisitionLabelSql}) = ${VENDOR_SOURCE_LABEL}`;
