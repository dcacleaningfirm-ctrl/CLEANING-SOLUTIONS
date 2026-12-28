import type { Config, Context } from "@netlify/functions";
import { MAX_PHOTOS, MAX_PHOTO_BYTES, stagePropertyPhotos, propertyPhotosEnabled } from "../../lib/property-photos.js";

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store", "x-content-type-options":"nosniff" } });
export async function uploadPropertyPhotos(req: Request, stage = stagePropertyPhotos) {
  if (req.method !== "POST") return json({error:"Method not allowed"},405);
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({error:"Request must come from this website"},403);
  if (!req.headers.get("content-type")?.startsWith("multipart/form-data;") ||
      Number(req.headers.get("content-length") || 0) > MAX_PHOTOS * MAX_PHOTO_BYTES + 16_000) return json({error:"Invalid upload format or size"},400);
  try {
    const reader = req.body?.getReader();
    if (!reader) return json({error:"Upload is empty"},400);
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const part=await reader.read();
      if(part.done)break;
      length+=part.value.byteLength;
      if(length>MAX_PHOTOS*MAX_PHOTO_BYTES+16_000){await reader.cancel();return json({error:"Upload is too large"},400);}
      chunks.push(part.value);
    }
    const bounded = Uint8Array.from(Buffer.concat(chunks.map(c=>Buffer.from(c))));
    const form=await new Response(bounded,{headers:{"content-type":req.headers.get("content-type")!}}).formData();
    for(const key of form.keys()) if(!["photos","phone","email","requestRef"].includes(key))return json({error:"Invalid upload field"},400);
    for(const [key,max] of [["phone",40],["email",200],["requestRef",100]] as const) {
      const values=form.getAll(key);
      if(values.length!==1||typeof values[0]!=="string"||values[0].length>max)return json({error:"Invalid upload details"},400);
    }
    const photos = form.getAll("photos");
    if (!photos.length || photos.length > MAX_PHOTOS || photos.some(p=>typeof p === "string" || p.type !== "image/jpeg" || p.size > MAX_PHOTO_BYTES)) return json({error:"Choose up to three photos under the size limit"},400);
    const files = await Promise.all(photos.map(async p=>new Uint8Array(await (p as File).arrayBuffer())));
    const result = await stage({ files, phone:form.get("phone"), email:form.get("email"), requestRef:String(form.get("requestRef") || "") });
    // No URL, storage key, bytes or public read endpoint is returned.
    return json(result,201);
  } catch (error) {
    return json({error:"Photos could not be saved. Choose up to three clear images, or remove photos and continue without them."},400);
  }
}
export default async (req: Request, context: Context) => {
  if (!propertyPhotosEnabled(context)) return json({error:"Use DCA’s main booking website to attach photos."},503);
  return uploadPropertyPhotos(req);
};
export const config: Config = {path:"/api/property-photos",method:"POST",rateLimit:{action:"rate_limit",aggregateBy:"ip",windowLimit:5,windowSize:60}};
