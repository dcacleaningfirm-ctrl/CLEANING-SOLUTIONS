// Limit duplicate scheduled work to known secondary Netlify projects.
// Context is supplied by Netlify, not taken from the request or a client header.
// Keep every ordinary public/staff API and all canonical schedules unchanged.
const secondarySiteIds = new Set([
  "2a85dacb-2cd2-440e-8732-84783a0f0e4c", // dcacleaningsolutions
  "cde9b68c-afd6-4983-9d05-fe6a9e138687", // idyllic-lollipop-74a59c
]);

export function shouldSkipScheduledWork(context?: { site?: { id?: string } }): boolean {
  // An absent/unknown site is not an identified duplicate: preserve behavior
  // in local tests and in any deployment not covered by this change.
  return secondarySiteIds.has(context?.site?.id ?? "");
}
