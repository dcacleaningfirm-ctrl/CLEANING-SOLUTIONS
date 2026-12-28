import type { Config, Context } from "@netlify/functions";
import { and, inArray, isNotNull } from "drizzle-orm";
import { cleanExpiredPropertyPhotos, cleanOrphanedPropertyPhotos, propertyPhotosEnabled } from "../../lib/property-photos.js";
export default async (_req: Request, context: Context) => {
  if (!propertyPhotosEnabled(context)) return new Response(null,{status:204});
  const removed=await cleanExpiredPropertyPhotos();
  const {db}=await import("../../db/index.js");
  const {leads}=await import("../../db/schema.js");
  const orphaned=await cleanOrphanedPropertyPhotos(async ids => {
    const rows=await db.select({id:leads.id}).from(leads).where(and(inArray(leads.id,ids),isNotNull(leads.customerId)));
    return new Set(rows.map(row=>row.id));
  });
  return Response.json({removed,orphaned});
};
export const config: Config={schedule:"0 10 * * *"};
