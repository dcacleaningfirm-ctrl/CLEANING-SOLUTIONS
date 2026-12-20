// Pilot rows are deliberately separate from customer leads.
export async function readOfficePilotResults(enabled: boolean, openStore: () => {
  list: (options: { prefix: string }) => Promise<{blobs: {key: string}[]}>;
  get: (key: string, options: {type: "json"}) => Promise<unknown>;
}) {
  if (!enabled) return null;
  const store = openStore();
  const {blobs} = await store.list({prefix:"outcomes/"});
  const values = await Promise.all(blobs.slice(0,25).map(({key}) => store.get(key,{type:"json"})));
  const rows = values.flatMap((v) => {
    if (!v || typeof v !== "object") return [];
    const {outcome,recordedAt} = v as Record<string,unknown>;
    if ((outcome !== "answered" && outcome !== "missed") || typeof recordedAt !== "string" || !Number.isFinite(Date.parse(recordedAt))) return [];
    return [{outcome,recordedAt}];
  });
  return rows.sort((a,b) => Date.parse(b.recordedAt)-Date.parse(a.recordedAt));
}
