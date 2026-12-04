import { furnaceCents, pilotFeeCents, pilotQuote } from "./grow-pilot-offers.mjs";

const form = document.querySelector("#grow-request");
const code = new URLSearchParams(location.search).get("offer");
const status = document.querySelector("#offer-status");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const furnace = document.querySelector("#furnace");

function refreshQuote() {
  const quote = pilotQuote(code, furnace.checked);
  if (!quote || quote.expired) {
    form.hidden = true;
    status.textContent = quote ? "This offer ended January 10, 2027." : "Open the offer link from your DCA message.";
    return false;
  }

  document.querySelector("#offer-name").textContent = quote.name;
  document.querySelector("#offer-scope").textContent = quote.scope;
  document.querySelector("#offer-total").textContent = money(quote.totalCents);
  document.querySelector("#offer-fee").textContent = "Includes the " + money(pilotFeeCents) + " environmental fee.";
  document.querySelector("#furnace-option").hidden = code !== "GROW-DUCTS";
  document.querySelector("#furnace-fee").textContent = money(furnaceCents);
  form.elements.promotion_code.value = code;
  form.elements.selected_add_ons.value = quote.furnace ? "Furnace cleaning" : "";
  form.elements.preferred_date.min = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
  form.hidden = false;
  return true;
}

furnace.addEventListener("change", refreshQuote);
form.addEventListener("submit", (event) => {
  if (!refreshQuote()) event.preventDefault();
});
refreshQuote();
