import type { Config } from "@netlify/functions";

// The obsolete cart endpoint accepted browser-supplied line prices and could
// initiate a Clover charge without a durable job/payment reservation. There
// are no current website callers. All public checkouts now use server-priced
// booking deposits and the protected /pay/voice link, or office invoice links.
export default async (req: Request) => {
  if (req.method !== "POST") return Response.json({error:"Method not allowed"},{status:405});
  return Response.json({
    error:"This old checkout is retired. Start a secure booking at https://www.dcacleaningsolutions.com/book or contact the office at (470) 485-3123."
  },{status:410,headers:{"cache-control":"no-store"}});
};

export const config: Config = {path:"/api/create-payment",method:"POST"};
