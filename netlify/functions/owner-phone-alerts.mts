import type { Config } from "@netlify/functions";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { employees } from "../../db/schema.js";
import { readSessionCookie } from "../../lib/manager-session.js";
import { publicPushKey, isDeviceRegistered, removeDevice, saveDevice, sendTrackedPhonePush, validDevice } from "../../lib/owner-push.js";

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export default async (req: Request) => {
  const session = await readSessionCookie(req);
  if (!session) return reply({error:"Active team sign-in required"}, 403);
  const [employee] = await db.select({ active: employees.active, temporary: employees.mustChangePin })
    .from(employees).where(eq(employees.id, session.employeeId)).limit(1);
  if (!employee?.active || employee.temporary) return reply({error:"Active team sign-in required"}, 403);
  if (req.method === "GET") return reply({ publicKey: await publicPushKey() });
  if (req.method !== "POST" || req.headers.get("origin") !== new URL(req.url).origin) return reply({error:"Invalid request"}, 403);
  const request = await req.json().catch(() => null);
  if (!validDevice(request?.device)) return reply({error:"Unsupported phone subscription"}, 400);
  if (request.action === "status") {
    return reply({ registered: await isDeviceRegistered(request.device, session.employeeId) });
  } else if (request.action === "disable") {
    await removeDevice(request.device.endpoint);
  } else if (request.action === "enable") {
    const failure = await sendTrackedPhonePush(
      request.device, "Test alert. Your DCA Pro phone alerts are ready.", "dashboard",
      { employeeId: session.employeeId, test: true },
    );
    if (failure?.expired) {
      await removeDevice(request.device.endpoint);
      return reply({error:failure.reason, reconnect:true}, 502);
    }
    if (failure) return reply({error:"The push service did not accept the test. Please try again."}, 502);
    await saveDevice(request.device, session.employeeId);
  } else return reply({error:"Unknown action"}, 400);
  return reply({ok:true});
};
export const config: Config = {path:"/api/owner-phone-alerts"};
