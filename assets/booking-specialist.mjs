/* Catalog-driven guide. No network calls, contact details, bookings or payments. */
const TRACKING = ["utm_source","utm_medium","utm_campaign","utm_term","utm_content","gclid","gbraid","wbraid","fbclid"];
const MONEY = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"});
export const money = n => MONEY.format(n);
export function trackedPath(path, search = "", saved = {}) {
  const url = new URL(path, "https://www.dcacleaningsolutions.com");
  if (url.origin !== "https://www.dcacleaningsolutions.com") return "/contact";
  const current = new URLSearchParams(search);
  const hasCurrent = TRACKING.some(key => current.has(key));
  for (const key of TRACKING) {
    const value = hasCurrent ? current.get(key) : saved[key];
    if (typeof value === "string" && value && !url.searchParams.has(key))
      url.searchParams.set(key, value.slice(0, 200));
  }
  return url.pathname + url.search + url.hash;
}

const options = (...pairs) => pairs.map(([value, label]) => ({value,label}));
export const questions = {
  service: {title:"What can we help you with?", choices:options(
    ["carpet","Carpet cleaning"],["duct","Air duct cleaning"],["dryer","Dryer vent cleaning"],
    ["carpetduct","Carpet + air ducts"],["move","Vacant-unit / move cleaning"],
    ["upholstery","Upholstery cleaning"],["other","HVAC, mold, flood cleanup or something else"])},
  carpet: {title:"How many standard carpeted areas?", note:"Oversized rooms may count as two. Stairs and landings count as areas.", choices:options(["small","1–2 standard rooms"],["three","3 standard bedrooms + hallway"],["five","4–5 standard rooms"],["large","More than 5 / oversized / not sure"])},
  carpetCondition: {title:"What is the carpet's condition?",choices:options(["normal","Routine cleaning"],["deep","Heavy soil / shampoo needed"],["pet","Pet stains or odors"],["severe","Severe staining or not sure"])},
  carpetDryer: {title:"Does one standard accessible dryer vent need cleaning too?",choices:options(["yes","Yes"],["no","No"],["uncertain","Roof / unusual access / not sure"])},
  ductScope: {title:"How many HVAC systems need cleaning?",choices:options(["one","One system"],["multiple","Multiple systems / not sure"])},
  ductCondition: {title:"What kind of cleaning do you need?",choices:options(["standard","Full system and furnace cleaning"],["sanitizer","Full system with sanitizer"],["dryer","Full system with sanitizer + one standard accessible dryer vent"],["unknown","Visible mold, repair, unusual access or not sure"])},
  dryerScope: {title:"Is the dryer vent standard and safely accessible?",choices:options(["yes","Yes, standard accessible vent"],["no","Roof / unusual access / repair / not sure"])},
  comboScope: {title:"Is it up to 5 standard carpeted areas and one HVAC system, with ordinary cleaning needs?",choices:options(["yes","Yes"],["no","Other size, special treatment or not sure"])},
  moveScope: {title:"Is it a small vacant unit (up to 1,000 sq. ft., 1 bedroom, 1 bathroom), ordinary condition, belongings removed and utilities on?",choices:options(["yes","Yes"],["no","Larger, occupied, heavy buildup or not sure"])},
  moveTier: {title:"How much cleaning do you need?",choices:options(["essential","Kitchen, bathroom, surfaces & floors"],["deep","Plus empty cabinets/appliance interiors & detailing"],["complete","Deep cleaning plus up to 3 carpeted areas"])},
  upholsteryScope: {title:"Do you have one standard sofa, one loveseat and one chair?",choices:options(["yes","Yes, ordinary condition"],["no","Different pieces, pet stains or delicate fabric"])},
};
const contact = (reason, path = "/contact") => ({kind:"quote", title:"Let’s get the right quote", reason, path, action:"Request a quote"});
const selectedOffer = (catalog, code, reason) => {
  const offer = catalog?.specials?.find(item => item.code === code);
  if (!offer || !Number.isFinite(offer.price) || offer.price <= 0 || !Number.isFinite(catalog.environmentalFee) || catalog.environmentalFee < 0)
    return contact("The package isn't available in the current catalog. The office can confirm the best option.");
  const total = Math.round((offer.price + catalog.environmentalFee) * 100) / 100;
  return {kind:"offer", title:offer.name, summary:offer.summary, includes:offer.includes || [], terms:offer.terms || [],
    total, deposit:Math.round(total * 20) / 100,
    path:offer.kind === "move" ? "/move-cleaning-specials?code="+code+"#request" : "/quote?code="+code,
    reason, action:"Review package & book"};
};
export function nextStep(answers, catalog) {
  const a=answers;
  if (!a.service) return "service";
  switch(a.service) {
    case "carpet":
      if (!a.carpet) return "carpet";
      if (a.carpet === "small") return contact("For one or two rooms, build an estimate from the regular service rates instead of paying for a larger package.", "/book");
      if (a.carpet === "large") return contact("We need to confirm the number of carpeted areas and condition before recommending a promotional price.", "/book");
      if (!a.carpetCondition) return "carpetCondition";
      if (a.carpetCondition === "severe") return contact("An office specialist should scope severe stains or restoration before a deposit.");
      if (!a.carpetDryer) return "carpetDryer";
      if (a.carpetDryer === "uncertain") return contact("Roof or unusual dryer-vent access needs a separate scope and price.");
      if (a.carpetDryer === "yes") {
        if (a.carpetCondition !== "normal") return contact("The carpet + dryer special is routine steam cleaning. The office can confirm the necessary treatments without stacking offers.");
        return selectedOffer(catalog,"FIVEDRY229","One combined offer covers both routine carpet cleaning and one accessible dryer vent.");
      }
      if (a.carpetCondition === "pet") return selectedOffer(catalog,"FIVEPET","Pet enzyme treatment is included in this package; severe contamination may need separate assessment.");
      if (a.carpetCondition === "deep") return selectedOffer(catalog,"FIVEDEEP","The selected package includes shampoo for heavier soil.");
      return selectedOffer(catalog,a.carpet === "three" ? "CARPET119" : "FIVESTEAM","Routine cleaning with fiber rinse and deodorizer.");
    case "duct":
      if (!a.ductScope) return "ductScope";
      if (a.ductScope !== "one") return contact("The office can scope all systems and available additional-unit rates.");
      if (!a.ductCondition) return "ductCondition";
      if (a.ductCondition === "unknown") return contact("Mold treatment, repairs and inaccessible components require inspection and a separate approved quote.");
      return selectedOffer(catalog,{standard:"DUCT299",sanitizer:"DUCT349",dryer:"DUCTDRY525"}[a.ductCondition],"One system, with the cleaning scope you selected.");
    case "dryer":
      if (!a.dryerScope) return "dryerScope";
      if (a.dryerScope !== "yes") return contact("Unusual or roof access, repairs and parts are quoted separately.");
      if (!Number.isFinite(catalog?.treatments?.dryerVent?.price) || !Number.isFinite(catalog?.environmentalFee)) return contact("The office can confirm the current rate.");
      {const total = Math.round((catalog.treatments.dryerVent.price + catalog.environmentalFee)*100)/100;
       return {kind:"offer",title:catalog.treatments.dryerVent.label,reason:"Stand-alone cleaning for one accessible vent.",summary:"Repairs and parts are not included.",includes:[],terms:[],total,deposit:Math.round(total*20)/100,path:"/book?service=dryer-vent",action:"Review estimate & book"};}
    case "carpetduct":
      if (!a.comboScope) return "comboScope";
      return a.comboScope === "yes" ? selectedOffer(catalog,"COMBO498","One combined offer for both services. It is not stacked with other promotions.") : contact("The office can scope systems, sizes and optional treatments.");
    case "move":
      if (!a.moveScope) return "moveScope";
      if (a.moveScope !== "yes") return contact("Larger, occupied or heavily soiled properties need a custom planning estimate before any deposit.","/move-cleaning-specials#request");
      if (!a.moveTier) return "moveTier";
      return selectedOffer(catalog,{essential:"MOVE249",deep:"MOVE399",complete:"MOVE599"}[a.moveTier],"You described an eligible small vacant unit. The booking form will confirm the scope.");
    case "upholstery":
      if (!a.upholsteryScope) return "upholsteryScope";
      return a.upholsteryScope === "yes" ? selectedOffer(catalog,"UPHOLSTERY199","This single promotion covers all three standard pieces.") : contact("Tell us the piece count, fabric and condition to confirm an appropriate estimate.");
    default: return contact("A specialist can confirm scope, service-area eligibility, availability and pricing before booking.");
  }
}
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}
export function mountSpecialist(doc=document, win=window) {
  if (doc.querySelector("[data-dca-specialist]") || !win.DCA_PRICING) return;
  const wrap = node("div","","dca-specialist"); wrap.dataset.dcaSpecialist="";
  const launcher = node("button","Need help booking?","dca-specialist-launch");
  launcher.type="button"; launcher.setAttribute("aria-expanded","false"); launcher.setAttribute("aria-controls","dca-specialist-panel");
  const panel = node("section","","dca-specialist-panel"); panel.id="dca-specialist-panel"; panel.hidden=true; panel.setAttribute("aria-labelledby","dca-specialist-title");
  const header=node("header","","dca-specialist-header");
  const heading=node("h2","DCA Booking Specialist"); heading.id="dca-specialist-title";
  const close=node("button","×","dca-specialist-close"); close.type="button"; close.setAttribute("aria-label","Close booking specialist");
  header.append(heading,close);
  const content=node("div","","dca-specialist-content");
  const privacy=node("p","Guided service recommendations · No personal or payment details needed.","dca-specialist-note");
  const controls=node("div","","dca-specialist-controls");
  const back=node("button","Back"); back.type="button";
  const restart=node("button","Start over"); restart.type="button";
  controls.append(back,restart); panel.append(header,privacy,content,controls); wrap.append(launcher,panel); doc.body.append(wrap);
  let answers={}, history=[];
  let saved={}; try {saved=JSON.parse(win.sessionStorage.getItem("dca-marketing-attribution") || "{}") || {};} catch {}
  const route=path=>trackedPath(path,win.location.search,saved);
  function render(focus=false) {
    const result=nextStep(answers,win.DCA_PRICING);
    content.replaceChildren();
    back.hidden=history.length===0; restart.hidden=history.length===0;
    if (typeof result==="string") {
      const q=questions[result]; const title=node("h3",q.title); title.tabIndex=-1; content.append(title);
      if(q.note) content.append(node("p",q.note,"dca-specialist-note"));
      const choices=node("div","","dca-specialist-choices");
      q.choices.forEach(option=>{
        const button=node("button",option.label);button.type="button";
        button.addEventListener("click",()=>{history.push(result);answers[result]=option.value;render(true);});
        choices.append(button);
      });
      content.append(choices); if(focus)title.focus();
    } else {
      const eyebrow=node("p",result.kind==="offer"?"Your recommended package":"Custom scope required","dca-specialist-kicker");
      const title=node("h3",result.title);title.tabIndex=-1;
      content.append(eyebrow,title,node("p",result.reason));
      if(result.kind==="offer") {
        const rate=node("p",money(result.total)+" total","dca-specialist-price");
        const deposit=node("p",money(result.deposit)+" estimated 20% deposit · published environmental fee included","dca-specialist-note");
        content.append(rate,deposit,node("p",result.summary));
        if(result.includes.length){const list=node("ul"); result.includes.forEach(i=>list.append(node("li",i)));content.append(list);}
        if(result.terms.length){const d=node("details");d.append(node("summary","Package scope & terms"));const list=node("ul");result.terms.forEach(i=>list.append(node("li",i)));d.append(list);content.append(d);}
        content.append(node("p","One offer per booking; no stacking. Final eligibility, scope, service area and availability are confirmed through the existing booking process. Extra treatments, unusual access, repairs and parts are separate unless expressly included.","dca-specialist-note"));
      }
      const link=node("a",result.action,"dca-specialist-action");link.href=route(result.path);content.append(link);
      const area=node("a","Check our service area","dca-specialist-secondary");area.href=route("/service-areas");content.append(area);
      if(focus)title.focus();
    }
  }
  function setOpen(open){panel.hidden=!open;launcher.setAttribute("aria-expanded",String(open));if(open)render(true);else launcher.focus();}
  launcher.addEventListener("click",()=>setOpen(panel.hidden));close.addEventListener("click",()=>setOpen(false));
  panel.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();setOpen(false);}});
  back.addEventListener("click",()=>{const last=history.pop();if(last)delete answers[last];render(true);});
  restart.addEventListener("click",()=>{answers={};history=[];render(true);});
}
if(typeof document!=="undefined") {
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",()=>mountSpecialist());
  else mountSpecialist();
}
