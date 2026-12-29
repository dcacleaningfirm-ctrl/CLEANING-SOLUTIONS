import type { Config } from "@netlify/functions";
import { db } from "../../db/index.js";
import { readSessionCookie } from "../../lib/manager-session.js";
import { handleOfficeTasks } from "../../lib/office-tasks.js";
import { officeTaskStore } from "../../lib/office-task-store.js";
export default async (req:Request) => handleOfficeTasks(req,{session:readSessionCookie,...officeTaskStore(db)});
export const config:Config={path:"/api/office-tasks"};
