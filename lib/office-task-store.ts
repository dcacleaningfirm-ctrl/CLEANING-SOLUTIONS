import { and, eq, inArray, ne, sql, asc } from "drizzle-orm";
import type { db as productionDb } from "../db/index.ts";
import { employees, officeTaskControl, officeTasks } from "../db/schema.ts";
import type { Scope, TaskRow, OfficeTaskDependencies } from "./office-tasks.ts";

const visible = (scope:Scope) => scope.primary ? undefined : and(eq(officeTasks.assigneeId,scope.employeeId),eq(officeTasks.ownerOnly,false));
// A single transaction for import; existing rows (including every staff edit)
// are NEVER overwritten. A stable unique source key makes repeat clicks safe.
export function officeTaskStore(db:typeof productionDb): Omit<OfficeTaskDependencies,"session"> { return {
  account:async id=>{const [row]=await db.select({id:employees.id,name:employees.name,role:employees.role,active:employees.active,mustChangePin:employees.mustChangePin}).from(employees).where(eq(employees.id,id));return row;},
  primaryOwnerId:async()=>{const [row]=await db.select({id:officeTaskControl.primaryOwnerId}).from(officeTaskControl).where(eq(officeTaskControl.singleton,1));return row?.id;},
  eligibleStaff:()=>db.select({id:employees.id,name:employees.name,role:employees.role,active:employees.active,mustChangePin:employees.mustChangePin}).from(employees).orderBy(asc(employees.name)),
  list:async(scope,page,filter)=>(await db.select().from(officeTasks).where(and(visible(scope),filter.assigneeId?eq(officeTasks.assigneeId,filter.assigneeId):undefined, filter.status==="open"?ne(officeTasks.status,"completed"):filter.status?eq(officeTasks.status,filter.status):undefined)).orderBy(sql`CASE ${officeTasks.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`,sql`${officeTasks.dueDate} ASC NULLS LAST`,asc(officeTasks.id)).limit(101).offset((page-1)*100)) as TaskRow[],
  summary:async(scope,today)=>{const [row]=await db.select({open:sql<number>`count(*) FILTER (WHERE ${officeTasks.status} != 'completed')::int`,overdue:sql<number>`count(*) FILTER (WHERE ${officeTasks.status} != 'completed' AND ${officeTasks.dueDate}<${today})::int`,dueToday:sql<number>`count(*) FILTER (WHERE ${officeTasks.status} != 'completed' AND ${officeTasks.dueDate}=${today})::int`}).from(officeTasks).where(visible(scope));return row||{open:0,overdue:0,dueToday:0};},
  get:async(scope,id)=>{const [row]=await db.select().from(officeTasks).where(and(visible(scope),eq(officeTasks.id,id)));return row as TaskRow|undefined;},
  existingKeys:async(keys)=>(await db.select({sourceKey:officeTasks.sourceKey}).from(officeTasks).where(inArray(officeTasks.sourceKey,keys))).map(r=>r.sourceKey),
  insert:async(rows)=>(await db.insert(officeTasks).values(rows).onConflictDoNothing({target:officeTasks.sourceKey}).returning({id:officeTasks.id})).length,
  update:async(scope,id,version,values,note)=>(await db.update(officeTasks).set({...values,history:sql`${officeTasks.history} || ${JSON.stringify([note])}::jsonb`,version:sql`${officeTasks.version}+1`,updatedAt:new Date()}).where(and(visible(scope),eq(officeTasks.id,id),eq(officeTasks.version,version))).returning({id:officeTasks.id})).length===1
}; }
