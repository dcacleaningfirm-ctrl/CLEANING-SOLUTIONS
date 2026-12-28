import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";

export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 1_150_000;
export const PENDING_PHOTO_MS = 24 * 60 * 60 * 1000;
// Netlify's trusted per-invocation Context supplies the actual site and deploy
// identity. No request header, hostname or build-only environment fallback.
export function propertyPhotosEnabled(context?: {site?:{id?:string};deploy?:{context?:string;published?:boolean}}): boolean {
  return context?.site?.id === "6905ad23-aaa9-4710-af39-cac89636bb92" &&
    context?.deploy?.context === "production" && context.deploy.published === true;
}
export function isPropertyPhotoForm(formName: string | null | undefined): boolean {
  return formName === "contact" || formName === "quick-estimate";
}
export const PHOTO_STORE = "customer-property-photos";
const MAX_DIMENSION = 2000;
const TOKEN_RE = /^[a-f0-9]{64}$/;
const REF_RE = /^[A-Za-z0-9_-]{16,100}$/;

export const propertyPhotoStore = () => getStore({ name: PHOTO_STORE, consistency: "strong" });
type PhotoStore = ReturnType<typeof propertyPhotoStore>;
type PhotoMeta = { version: 1; requestRef: string; binding: string; expiresAt: number; lengths: number[]; createdAt: number };
type PhotoClaim = { leadId: number; requestRef: string; claimedAt: number };
export type PhotoReference = { token: string; requestRef: string };

function hash(value: string) { return crypto.createHash("sha256").update(value).digest("hex"); }
export function contactBinding(phone: unknown, email: unknown): string | null {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 11 && digits[0] === "1") digits = digits.slice(1);
  if (digits.length !== 10) return null;
  return hash(digits + "|" + String(email || "").trim().toLowerCase().slice(0, 200));
}

export function photoReference(token: unknown, requestRef: unknown): PhotoReference | null {
  if (token === "" || token == null) return null;
  if (typeof token !== "string" || typeof requestRef !== "string" || !TOKEN_RE.test(token) || !REF_RE.test(requestRef)) {
    throw new Error("Property photos could not be verified. Please reselect them or continue without photos.");
  }
  return { token, requestRef };
}

// Run strictly after the lead has been imported. An invalid, expired or
// mismatched token must never turn a completed customer inquiry into a lost lead.
export async function attachImportedPropertyPhotos(input: {
  token:unknown; requestRef:unknown; leadId:number; customerId:number|null;
  phone:unknown; email:unknown;
}, onFailure:()=>Promise<void>, claim=claimPropertyPhotos): Promise<boolean> {
  try {
    const reference=photoReference(input.token,input.requestRef);
    if (reference) {
      if (!input.customerId) throw new Error("Photo request no longer has a customer");
      await claim(reference,{leadId:input.leadId,phone:input.phone,email:input.email});
    }
    return false;
  } catch {
    await onFailure();
    return true;
  }
}

// Accept only a bounded JPEG normalized by the customer's browser. Reject
// metadata-carrying APP1/APP2/APP13 etc., comments, unsupported geometry and
// truncated/non-image uploads. Only private authenticated image responses
// are ever served, with a fixed MIME type and nosniff.
export function validPropertyJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 64 || bytes.length > MAX_PHOTO_BYTES ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
      bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
  let pos = 2;
  let dimensions = false;
  while (pos < bytes.length - 2) {
    if (bytes[pos++] !== 0xff) return false;
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef && marker !== 0xe0 && marker !== 0xee)) return false;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || pos + 2 >= bytes.length) return false;
    const size = (bytes[pos] << 8) | bytes[pos + 1];
    if (size < 2 || pos + size > bytes.length - 2) return false;
    if (marker === 0xe0 && (size !== 16 || Buffer.from(bytes.subarray(pos + 2,pos + 7)).toString("hex") !== "4a46494600")) return false;
    if (marker === 0xee && (size !== 14 || Buffer.from(bytes.subarray(pos + 2,pos + 7)).toString("ascii") !== "Adobe")) return false;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (size < 8 || bytes[pos + 2] !== 8) return false;
      const height = bytes[pos + 3] * 256 + bytes[pos + 4];
      const width = bytes[pos + 5] * 256 + bytes[pos + 6];
      if (!height || !width || height > MAX_DIMENSION || width > MAX_DIMENSION) return false;
      dimensions = true;
    }
    // Canvas emits sequential JPEG. The scan must contain data and a final
    // EOI; reject additional APP/comment or unexpected markers in the scan.
    if (marker === 0xda) {
      if (!dimensions || size < 6 || pos + size >= bytes.length - 2) return false;
      for (let n = pos + size; n < bytes.length - 2; n++) {
        if (bytes[n] !== 0xff) continue;
        const following = bytes[++n];
        if (following === 0x00 || (following >= 0xd0 && following <= 0xd7)) continue;
        // Progressive/multiple scan data is deliberately unsupported to bound validation.
        return false;
      }
      return true;
    }
    pos += size;
  }
  return false;
}

export async function stagePropertyPhotos(input: { files: Uint8Array[]; phone: unknown; email: unknown; requestRef: string }, store: PhotoStore = propertyPhotoStore(), now = Date.now()) {
  if (!REF_RE.test(input.requestRef) || !input.files.length || input.files.length > MAX_PHOTOS ||
      !input.files.every(validPropertyJpeg)) throw new Error("Choose up to three valid photos. JPEG, PNG and WebP are supported by the photo picker.");
  const binding = contactBinding(input.phone, input.email);
  if (!binding) throw new Error("Enter a valid phone number before attaching property photos.");
  const token = crypto.randomBytes(32).toString("hex");
  const bytes = Buffer.concat(input.files.map(b => Buffer.from(b)));
  const metadata: PhotoMeta = { version: 1, requestRef: input.requestRef, binding, expiresAt: now + PENDING_PHOTO_MS, lengths: input.files.map(f => f.length), createdAt: now };
  const result = await store.set("pending/" + hash(token), Uint8Array.from(bytes).buffer, { metadata, onlyIfNew: true });
  if (!result.modified) throw new Error("Photos could not be saved. Please try again.");
  return { token, requestRef: input.requestRef, count: metadata.lengths.length };
}

function metadataOf(value: unknown): PhotoMeta | null {
  const m = value as PhotoMeta;
  return m?.version === 1 && typeof m.requestRef === "string" && typeof m.binding === "string" &&
    Array.isArray(m.lengths) && m.lengths.length > 0 && m.lengths.length <= MAX_PHOTOS &&
    m.lengths.every(n => Number.isInteger(n) && n > 0 && n <= MAX_PHOTO_BYTES) ? m : null;
}

// A random submission token can be consumed only by the same contact,
// request reference and one lead. A replay of the same lead is idempotent;
// the conditional claim prevents two different leads adopting a batch.
export async function claimPropertyPhotos(reference: PhotoReference | null, binding: { leadId: number; phone: unknown; email: unknown }, store: PhotoStore = propertyPhotoStore(), now = Date.now()) {
  if (!reference) return 0;
  if (!Number.isSafeInteger(binding.leadId) || binding.leadId <= 0 || !TOKEN_RE.test(reference.token) || !REF_RE.test(reference.requestRef)) throw new Error("Invalid photo reference");
  const digest = hash(reference.token), leadKey = "lead/" + binding.leadId, pendingKey = "pending/" + digest, claimKey = "claim/" + digest;
  const contact = contactBinding(binding.phone, binding.email);
  if (!contact) throw new Error("Photo contact could not be verified");
  const existing = await store.getMetadata(leadKey);
  if (existing) {
    const prior = metadataOf(existing.metadata);
    if (prior && existing.metadata.digest === digest && prior.binding === contact && prior.requestRef === reference.requestRef) return prior.lengths.length;
    throw new Error("This inquiry already has a different photo batch");
  }
  const pending = await store.getWithMetadata(pendingKey, { type: "arrayBuffer" });
  const m = pending && metadataOf(pending.metadata);
  if (!pending || !m || m.expiresAt < now || m.binding !== contact || m.requestRef !== reference.requestRef ||
      m.lengths.reduce((sum,n)=>sum+n,0) !== pending.data.byteLength) throw new Error("Property photo link expired or does not match this request");
  const claimed: PhotoClaim = { leadId: binding.leadId, requestRef: reference.requestRef, claimedAt: now };
  const assigned = await store.setJSON(claimKey, claimed, { onlyIfNew: true });
  if (!assigned.modified) {
    const prior = await store.get(claimKey, { type: "json" }) as PhotoClaim | null;
    if (!prior || prior.leadId !== claimed.leadId || prior.requestRef !== claimed.requestRef) throw new Error("Photo batch was already attached to a different request");
  }
  const saved = await store.set(leadKey, pending.data, { metadata: { ...m, digest }, onlyIfNew: true });
  if (!saved.modified) {
    const prior = await store.getMetadata(leadKey);
    if (!prior || prior.metadata.digest !== digest) throw new Error("A different photo batch is already attached to this request");
  }
  await store.delete(pendingKey);
  return m.lengths.length;
}

export async function removeLeadPropertyPhotos(leadId: number, store: PhotoStore = propertyPhotoStore()) {
  if (!Number.isSafeInteger(leadId) || leadId <= 0) return;
  await store.delete("lead/" + leadId);
}
// Only orphaned or customer-detached lead photos are removed. DB lookup is
// batched by the caller; on DB failure no page is deleted.
export async function cleanOrphanedPropertyPhotos(
  retainedLeadIds: (ids: number[]) => Promise<Set<number>>,
  store: PhotoStore = propertyPhotoStore()
) {
  let removed = 0;
  for await (const page of store.list({prefix:"lead/",paginate:true})) {
    const entries = page.blobs.map(b=>({key:b.key,id:Number(b.key.slice(5))})).filter(b=>Number.isSafeInteger(b.id)&&b.id>0&&b.key==="lead/"+b.id);
    for(let offset=0;offset<entries.length;offset+=100) {
      const batch=entries.slice(offset,offset+100);
      const retained=await retainedLeadIds(batch.map(e=>e.id));
      for(const entry of batch) if(!retained.has(entry.id)) {
        await removeLeadPropertyPhotos(entry.id,store); removed++;
      }
    }
  }
  return removed;
}

export async function propertyPhotoCount(leadId: number, store: PhotoStore = propertyPhotoStore()) {
  const record = await store.getMetadata("lead/" + leadId);
  return metadataOf(record?.metadata)?.lengths.length || 0;
}
export async function readPropertyPhoto(leadId: number, index: number, store: PhotoStore = propertyPhotoStore()): Promise<ArrayBuffer | null> {
  if (!Number.isSafeInteger(leadId) || leadId <= 0 || !Number.isInteger(index) || index < 0 || index >= MAX_PHOTOS) return null;
  const record = await store.getWithMetadata("lead/" + leadId, { type:"arrayBuffer" });
  const m = metadataOf(record?.metadata);
  if (!record || !m || index >= m.lengths.length || m.lengths.reduce((a,b)=>a+b,0) !== record.data.byteLength) return null;
  const start = m.lengths.slice(0,index).reduce((a,b)=>a+b,0);
  return record.data.slice(start,start+m.lengths[index]);
}

// Each pending upload expires even if its browser never submits. The nightly
// canonical-only task removes expired data; successful claims delete it now.
export async function cleanExpiredPropertyPhotos(store: PhotoStore = propertyPhotoStore(), now = Date.now()) {
  let removed=0;
  for await (const page of store.list({ prefix:"pending/", paginate:true })) {
    for (const blob of page.blobs) {
      const record = await store.getMetadata(blob.key);
      const m = metadataOf(record?.metadata);
      if (m && m.expiresAt < now) {
        await store.delete(blob.key);
        removed++;
      }
    }
  }
  // Short-lived replay markers are no longer needed after pending data has expired.
  for await (const page of store.list({ prefix:"claim/", paginate:true })) {
    for (const blob of page.blobs) {
      const claim = await store.get(blob.key,{type:"json"}) as PhotoClaim|null;
      if (claim && claim.claimedAt < now-2*PENDING_PHOTO_MS &&
          !await store.getMetadata(blob.key.replace("claim/","pending/"))) {
        await store.delete(blob.key);
      }
    }
  }
  return removed;
}
