/** Successful authenticated operational mutations not covered by a dedicated alert. */
export function ownerMutationActivity(method: string, path: string): { body:string; view:string } | null {
  if (!["POST","PATCH","PUT","DELETE"].includes(method)) return null;
  const job = path.match(/^jobs\/(\d+)\/(invoice(?:\/.*)?|items|notes|confirmation|locate)$/);
  if (job) {
    const label = job[2].startsWith("invoice") ? "invoice activity" : job[2] === "items" ? "ticket updated" : job[2] === "notes" ? "note added" : job[2] === "confirmation" ? "confirmation activity" : "service location updated";
    return {body:"Job #" + job[1] + " · " + label + ".",view:"jobs"};
  }
  if (/^leads\/\d+\/notes$/.test(path)) return {body:"A lead follow-up note was added.",view:"leads"};
  if (/^customers(?:\/\d+(?:\/.*)?|\/import)$/.test(path)) return {body:"Customer record or service history updated.",view:"dashboard"};
  if (path.startsWith("commercial/")) return {body:"Commercial account, work order or invoice updated.",view:"dashboard"};
  if (path === "crew" || /^crew\/\d+(?:\/pin)?$/.test(path)) return {body:"Crew account activity recorded.",view:"dashboard"};
  if (/^marketing\/(?:campaigns(?:\/\d+(?:\/(?:launch|pause|resume|cancel|send))?)?|manual-sms\/sent)$/.test(path)) return {body:"Marketing campaign or outreach activity recorded.",view:"dashboard"};
  return null;
}
