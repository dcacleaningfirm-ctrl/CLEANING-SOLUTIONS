/* Decorate only the new resource entry/exit links, preserving existing referral
 * evidence without writing storage, creating attribution, or tracking clicks. */
const fields = ["utm_source","utm_medium","utm_campaign","utm_content","utm_term","gclid","gbraid","wbraid","fbclid"];
export function resourceLink(href, search, previous = {}) {
  const origin = "https://www.dcacleaningsolutions.com";
  const url = new URL(href, origin);
  if (url.origin !== origin || !href.startsWith("/") || href.startsWith("//")) return href;
  const current = new URLSearchParams(search);
  const tagged = fields.some(key => current.has(key));
  for (const field of fields) {
    const value = tagged ? current.get(field) : previous?.[field];
    if (typeof value === "string" && value && !url.searchParams.has(field)) {
      url.searchParams.set(field, value.slice(0, 200));
    }
  }
  return url.pathname + url.search + url.hash;
}
if (typeof document !== "undefined") {
  let previous = {};
  try { previous = JSON.parse(window.sessionStorage.getItem("dca-marketing-attribution") || "{}") || {}; } catch {}
  for (const anchor of document.querySelectorAll("a[data-resource-link]")) {
    const href = anchor.getAttribute("href");
    if (href) anchor.setAttribute("href",resourceLink(href,window.location.search,previous));
  }
}
