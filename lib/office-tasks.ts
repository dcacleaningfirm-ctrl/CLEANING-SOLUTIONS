// Private checklist API; separate from official job/customer/payment data.
import { createHash, randomUUID } from "node:crypto";
import { can, isOwner, type SessionPayload } from "./manager-session.ts";

export const TASK_STATUSES = ["pending", "in_progress", "waiting", "completed"] as const;
export const TASK_PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type TaskStatus = typeof TASK_STATUSES[number];
export type TaskPriority = typeof TASK_PRIORITIES[number];
type Account = { id: number; name: string; role: string; active: boolean; mustChangePin: boolean | null };
export type TaskNote = { at: string; by: string; status: TaskStatus; note: string; imported?: boolean };
export type TaskInput = { sourceKey: string; title: string; details: string; assigneeId: number; ownerOnly: boolean; status: TaskStatus; priority: TaskPriority; dueDate: string | null; history: TaskNote[]; createdBy: number };
export type TaskRow = TaskInput & { id: number; version: number; createdAt: Date; updatedAt: Date };
export type Scope = { primary: boolean; employeeId: number };
export interface OfficeTaskDependencies {
  session(req: Request): Promise<SessionPayload | null>;
  account(id: number): Promise<Account | undefined>;
  primaryOwnerId(): Promise<number | undefined>;
  eligibleStaff(): Promise<{id: number; name:string; role:string; active:boolean; mustChangePin:boolean|null}[]>;
  list(scope: Scope, page: number, filter: { assigneeId?: number; status?: TaskStatus | "open" }): Promise<TaskRow[]>;
  summary(scope: Scope, today: string): Promise<{open:number; overdue:number; dueToday:number}>;
  get(scope: Scope, id: number): Promise<TaskRow | undefined>;
  existingKeys(keys: string[]): Promise<string[]>;
  insert(rows: TaskInput[]): Promise<number>;
  update(scope: Scope, id: number, version: number, values: Partial<TaskInput>, note: TaskNote): Promise<boolean>;
  now?: () => Date;
}
const PAGE_SIZE = 100;
const MAX_ROWS = 150;
const SECRET_TEXT = /\b(?:otp|(?:verification|login|security|password[- ]reset|authentication|recovery|access)\s+(?:code|password|pin|passcode)|credit card number|bank account number|social security number)\b/i;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid task data.");
  return value as Record<string, unknown>;
}
function str(value: unknown, limit: number, required = false): string {
  if (typeof value !== 'string' || value.length > limit) throw Error("Invalid or too-long task text.");
  const val = value.trim();
  if (required && !val) throw Error("Enter a task title or outcome.");
  if (SECRET_TEXT.test(val)) throw Error("Do not include credentials or sensitive financial identifiers in tasks.");
  return val;
}
function safeTaskDetails(value:unknown):string {
  const details=str(value,2500);const lines=details.split(/\r?\n/).filter(l=>/^Work link:/i.test(l));
  if(lines.length>5)throw Error("A task can contain up to five work links.");
  for(const line of lines){
    const raw=line.replace(/^Work link:\s*/i,"").trim();
    try{if(!raw||raw.length>1000||/\s|[\x00-\x1f\x7f]/.test(raw))throw Error();const u=new URL(raw);
      if(u.protocol!=="https:"||u.username||u.password||!u.hostname||u.port&&u.port!=="443"||/(?:reset|recover|verify|activate|invite|magic[-_]?link|checkout|payment[-_]?link|authorize|oauth|authenticator|sign[-_]?in|login[-_]?actions)(?:[\W_]|$)/i.test(decodeURIComponent(u.pathname))||Array.from(u.searchParams.keys()).some(k=>/token|secret|signature|auth|password|credential|session|code|key|pin|otp/i.test(k))||u.hash&&/token|secret|signature|password|session|otp|reset|code=/i.test(decodeURIComponent(u.hash)))throw Error();
    }catch{throw Error("Use ordinary HTTPS work links without login or payment credentials.");}
  }
  return details;
}
function safeStatus(value: unknown): TaskStatus {
  if (!TASK_STATUSES.includes(value as TaskStatus)) throw Error("Choose a valid task status.");
  return value as TaskStatus;
}
function safePriority(value: unknown): TaskPriority {
  if (!TASK_PRIORITIES.includes(value as TaskPriority)) throw Error("Choose a valid priority.");
  return value as TaskPriority;
}
function positiveInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw Error("Invalid task or assignee ID.");
  return value;
}
function safeDate(value: unknown): string|null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value + 'T00:00:00Z').toISOString().slice(0,10) !== value) throw Error("Enter a valid due date.");
  return value;
}
function assertKeys(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).some(k => !keys.includes(k))) throw Error("Unexpected task field.");
}
function eligible(account: Account | undefined): account is Account {
  return !!account && account.active && !account.mustChangePin && can(account.role,"office_tasks");
}
export function isTaskPrimary(account: Account, primaryId: number) { return account.id === primaryId && isOwner(account.role); }
export function taskVisible(task: Pick<TaskRow,"assigneeId"|"ownerOnly">, scope: Scope) {
  return scope.primary || (!task.ownerOnly && task.assigneeId === scope.employeeId);
}
function json(data: unknown, status=200) { return Response.json(data,{status,headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff"}}); }
function dateInAtlanta(now: Date) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York", year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
async function body(req: Request): Promise<Record<string,unknown>> {
  const reader = req.body?.getReader(); if (!reader) throw Error("Missing task data.");
  const decoder = new TextDecoder(); let raw="", length=0;
  while (true) { const chunk=await reader.read(); if (chunk.done) break; length+=chunk.value.byteLength;
    if(length>350_000){await reader.cancel();throw Error("Task import too large (350 KB maximum).");}
    raw+=decoder.decode(chunk.value,{stream:true});
  }
  raw+=decoder.decode(); return object(JSON.parse(raw));
}
function validatedFields(row:Record<string,unknown>, eligibleIds:Set<number>, primaryId:number) {
  const assigneeId=positiveInt(row.assigneeId);
  if (!eligibleIds.has(assigneeId)) throw Error("Choose an active office account.");
  if (typeof row.ownerOnly !== "boolean") throw Error("Choose a visibility setting.");
  if (row.ownerOnly && assigneeId !== primaryId) throw Error("Owner-only tasks must be assigned to the primary owner.");
  return { title:str(row.title,180,true),details:safeTaskDetails(row.details??""),assigneeId,ownerOnly:row.ownerOnly,status:safeStatus(row.status),priority:safePriority(row.priority),dueDate:safeDate(row.dueDate) };
}
function normalizedImport(rows:unknown, staff:Set<number>, primaryId:number, actor:Account, now:Date):TaskInput[] {
  if(!Array.isArray(rows)||rows.length<1||rows.length>MAX_ROWS)throw Error("Import 1–150 tasks at once.");
  const found=new Set<string>();
  return rows.map(val=>{
    const row=object(val);assertKeys(row,["sourceKey","title","details","assigneeId","ownerOnly","status","priority","dueDate","outcome"]);
    const sourceKey=str(row.sourceKey,140,true);
    if(!/^checklist:[a-zA-Z0-9_.:/-]+$/.test(sourceKey)||found.has(sourceKey))throw Error("Each import item must have a unique, stable checklist: source key.");
    found.add(sourceKey); const fields=validatedFields(row,staff,primaryId); const outcome=str(row.outcome??"",2500,fields.status==="completed");
    return {...fields, sourceKey, createdBy:actor.id,history:outcome?[{at:now.toISOString(),by:actor.name,status:fields.status,note:outcome,imported:true}]:[]};
  });
}
// Preview token covers every submitted row (except server timestamps) and the
// exact stage outcome. It is not an authorization token; current session and
// assignment are separately checked, including each import attempt.
function previewHash(rows:TaskInput[]) { return createHash("sha256").update(JSON.stringify(rows.map(r=>({...r,history:r.history.map(n=>({status:n.status,note:n.note}))})))).digest("hex"); }

export async function handleOfficeTasks(req:Request,deps:OfficeTaskDependencies):Promise<Response> {
  try {
    const session=await deps.session(req);
    if(!session)return json({error:"Not authenticated."},401);
    const actor=await deps.account(session.employeeId);
    if(!actor||actor.id!==session.employeeId||!actor.active)return json({error:"Not authenticated."},401);
    if(!eligible(actor))return json({error:"Office Tasks requires an active office account with a permanent PIN."},403);
    const primaryId=await deps.primaryOwnerId();
    if(!primaryId)return json({error:"Office Tasks owner configuration needs review."},503);
    const scope:Scope={primary:isTaskPrimary(actor,primaryId),employeeId:actor.id};
    const now=deps.now?.()||new Date(); const url=new URL(req.url);
    if(req.method==="GET") {
      const today=dateInAtlanta(now);
      if(url.searchParams.get("summary")==="1") return json(await deps.summary(scope,today));
      const taskRaw=url.searchParams.get("task");
      if(taskRaw!==null){
        if(!/^[1-9]\d*$/.test(taskRaw)||!Number.isSafeInteger(Number(taskRaw)))return json({error:"Invalid task link."},400);
        const row=await deps.get(scope,Number(taskRaw));
        if(!row||!taskVisible(row,scope))return json({error:"Task not found or not assigned to this account."},404);
        const staff=scope.primary?(await deps.eligibleStaff()).filter(a=>can(a.role,"office_tasks")).map(a=>({id:a.id,name:a.name,eligible:eligible(a)})):[];
        return json({tasks:[row],staff,primary:scope.primary,employeeId:actor.id,page:1,hasMore:false,today,summary:await deps.summary(scope,today)});
      }
      const page=Number(url.searchParams.get("page")||1);
      if(!Number.isSafeInteger(page)||page<1||page>1000)return json({error:"Invalid page."},400);
      const status=url.searchParams.get("status")||"open";
      if(status!=="all"&&status!=="open"&&!TASK_STATUSES.includes(status as TaskStatus))return json({error:"Invalid status filter."},400);
      const assigneeRaw=url.searchParams.get("assignee");
      if(assigneeRaw&&!scope.primary)return json({error:"Only the primary owner may filter by other staff."},403);
      const assigneeId=assigneeRaw?Number(assigneeRaw):undefined;
      if(assigneeRaw&&(!Number.isSafeInteger(assigneeId)||Number(assigneeId)<1))return json({error:"Invalid assignee."},400);
      const rows=await deps.list(scope,page,{assigneeId,status:status==="all"?undefined:status as TaskStatus|"open"});
      // A second permission check in the handler guards against miswired stores.
      const tasks=rows.filter(row=>taskVisible(row,scope)).slice(0,PAGE_SIZE);
      const staff=scope.primary?(await deps.eligibleStaff()).filter(a=>can(a.role,"office_tasks")).map(a=>({id:a.id,name:a.name,eligible:eligible(a)})):[];
      return json({tasks,staff,primary:scope.primary,employeeId:actor.id,page,hasMore:rows.length>PAGE_SIZE&&page<1000,today,summary:await deps.summary(scope,today)});
    }
    if(req.method!=="POST"&&req.method!=="PATCH")return json({error:"Method not allowed."},405);
    if(req.headers.get("origin")!==url.origin||!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")||""))return json({error:"Only same-origin JSON requests are permitted."},403);
    let value:Record<string,unknown>;
    try{value=await body(req);}catch(e){return json({error:e instanceof SyntaxError?"Invalid JSON.":(e instanceof Error?e.message:"Invalid request.")},400);}
    if(req.method==="POST") {
      if(!scope.primary)return json({error:"Only the primary owner may create or import tasks."},403);
      const staff=new Set((await deps.eligibleStaff()).filter(eligible).map(a=>a.id));
      if(value.action==="create"){
        let input:TaskInput;
        try{assertKeys(value,["action","title","details","assigneeId","ownerOnly","status","priority","dueDate","outcome"]);const fields=validatedFields(value,staff,primaryId);
          const outcome=str(value.outcome??"",2500,fields.status==="completed");input={...fields,sourceKey:"manual:"+randomUUID(),createdBy:actor.id,history:outcome?[{at:now.toISOString(),by:actor.name,status:fields.status,note:outcome}]:[]};
        }catch(e){return json({error:(e as Error).message},400);}
        return json({created:await deps.insert([input])},201);
      }
      if(value.action!=="preview"&&value.action!=="import")return json({error:"Choose create, preview or import."},400);
      let rows:TaskInput[];
      try {assertKeys(value,value.action==="preview"?["action","rows"]:["action","rows","previewToken","confirmed"]);rows=normalizedImport(value.rows,staff,primaryId,actor,now);} catch(e){return json({error:(e as Error).message},400);}
      const token=previewHash(rows);
      if(value.action==="preview"){
        const known=new Set(await deps.existingKeys(rows.map(r=>r.sourceKey)));
        return json({previewToken:token,existing:known.size,new:rows.length-known.size,rows:rows.map(r=>({sourceKey:r.sourceKey,title:r.title,assigneeId:r.assigneeId,ownerOnly:r.ownerOnly,status:r.status,priority:r.priority,dueDate:r.dueDate,existing:known.has(r.sourceKey)}))});
      }
      if(value.confirmed!==true||value.previewToken!==token)return json({error:"Preview these exact rows before confirming import."},409);
      const created=await deps.insert(rows);
      return json({created,existing:rows.length-created});
    }
    let id:number,version:number;
    try{id=positiveInt(value.id);version=positiveInt(value.version);}catch(e){return json({error:(e as Error).message},400);}
    const row=await deps.get(scope,id);
    if(!row||!taskVisible(row,scope))return json({error:"Task not found."},404);
    if(version!==row.version)return json({error:"Task changed. Refresh before editing."},409);
    let fields:Partial<TaskInput>,note:string,status:TaskStatus;
    try{
      assertKeys(value,scope.primary?["id","version","title","details","assigneeId","ownerOnly","status","priority","dueDate","outcome"]:["id","version","status","outcome"]);
      if(scope.primary&&("title" in value||"details" in value||"assigneeId" in value||"ownerOnly" in value||"priority" in value||"dueDate" in value)){
        const staff=new Set((await deps.eligibleStaff()).filter(eligible).map(a=>a.id));
        const edit=validatedFields({...row,...value},staff,primaryId);
        // Do not silently transfer history from a private task to another person.
        if(row.ownerOnly&&!edit.ownerOnly)throw Error("Create a separate staff task instead of exposing owner-only history.");
        // Similarly, never make a formerly shared task private then later share it.
        if(!row.ownerOnly&&edit.ownerOnly)throw Error("Create a separate owner-only task instead of changing prior visibility.");
        fields=edit; status=edit.status;
      } else {status=safeStatus(value.status??row.status);fields={status};}
      note=str(value.outcome??"",2500,true);
    }catch(e){return json({error:(e as Error).message},400);}
    const changed=await deps.update(scope,id,version,fields,{at:now.toISOString(),by:actor.name,status,note});
    return changed?json({saved:true}):json({error:"Task changed. Refresh before editing."},409);
  }catch{return json({error:"Office Tasks temporarily unavailable."},503);}
}
