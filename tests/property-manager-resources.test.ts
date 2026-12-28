import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resourceLink } from "../assets/resource-link-attribution.mjs";

const file=(name:string)=>readFileSync(name,"utf8");
const route="/property-manager-resources";
const pdf="/assets/resources/dca-property-manager-resource-guides.pdf";
test("canonical resource page contains accessible full text, stable download and contextual navigation",()=>{
  const html=file("property-manager-resources.html");
  assert.match(html,/<link rel="canonical" href="https:\/\/www\.dcacleaningsolutions\.com\/property-manager-resources">/);
  assert.equal([...html.matchAll(/<h1>/g)].length,1);
  assert.match(html,/id="turnover-checklist"/);
  assert.match(html,/id="dryer-vent-guide"/);
  assert.equal([...html.matchAll(/<li>/g)].length,18);
  assert.match(html,/do not dismantle equipment/);
  assert.match(html,/stop use and seek appropriate emergency or qualified repair help/);
  assert.match(html,/Cleaning is not a repair/);
  assert.match(html,/No signup required/);
  assert.equal([...html.matchAll(/href="\/assets\/resources\/dca-property-manager-resource-guides\.pdf" download/g)].length,2);
  assert.equal(readFileSync(pdf.slice(1)).subarray(0,5).toString(),"%PDF-");
  assert.match(file("commercial-cleaning.html"),/href="\/property-manager-resources#turnover-checklist" data-resource-link/);
  assert.match(file("dryer-vent-cleaning.html"),/href="\/property-manager-resources#dryer-vent-guide" data-resource-link/);
  assert.equal(file("sitemap.xml").split("https://www.dcacleaningsolutions.com"+route).length,2);
  assert.match(file("_redirects"),/\/property-manager-resources \/property-manager-resources\.html 200/);
  assert.match(file("_headers"),/\/property-manager-resources\n  Content-Security-Policy:/);
});
test("new resource links carry real referral evidence without overwriting or inventing source",()=>{
  assert.equal(resourceLink(route+"#turnover-checklist","?utm_source=ceohero&utm_medium=referral&utm_campaign=leadlove&email=not-needed"),
    route+"?utm_source=ceohero&utm_medium=referral&utm_campaign=leadlove#turnover-checklist");
  assert.equal(resourceLink("/contact","",{utm_source:"square",utm_medium:"referral"}),"/contact?utm_source=square&utm_medium=referral");
  assert.equal(resourceLink("/contact","?gclid=123",{utm_source:"stale"}),"/contact?gclid=123");
  assert.equal(resourceLink("/contact",""),"/contact");
  assert.equal(resourceLink("https://external.example/","?gclid=123"),"https://external.example/");
  assert.equal(resourceLink("//external.example/","?gclid=123"),"//external.example/");
});
test("existing service page and general booking calls-to-action stay in place",()=>{
  const dryer=file("dryer-vent-cleaning.html");
  assert.match(dryer,/href="\/book\/add-ons\?service=dryer-vent"/);
  assert.match(dryer,/\$175 standalone or \$60 with another cleaning service/);
  assert.match(dryer,/repairs and parts are not included/);
  assert.match(file("commercial-cleaning.html"),/mailto:info@dcacleaningsolutions\.com\?subject=Commercial%20Cleaning%20Quote%20Request/);
  assert.match(file("_redirects"),/\/book\s+\/book\/index\.html\s+200/);
  assert.match(file("_redirects"),/\/quote\s+\/quote\.html\s+200/);
  assert.doesNotMatch(file("book/index.html"),/property-manager-resources/);
  assert.doesNotMatch(file("quote.html"),/property-manager-resources/);
});
