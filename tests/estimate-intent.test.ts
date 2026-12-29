import test from "node:test";
import assert from "node:assert/strict";
import {remoteEstimateIntent,serviceBookingError} from "../lib/estimate-intent.ts";
test("explicit quote requests and separate actual service authorization",()=>{
 for(const words of ["just an estimate","I need an estimate for air duct cleaning","can you come out for a free quote","quote","I want an on-site estimate","send me a quote"])assert.equal(remoteEstimateIntent(words),true,words);
 for(const words of ["I accept the quote","I want to schedule carpet cleaning","what's included","how much does it cost","yes"])assert.equal(remoteEstimateIntent(words),false,words);
 assert.equal(serviceBookingError({serviceType:"Air duct cleaning",serviceAccepted:true}),null);
 assert.match(serviceBookingError({serviceType:"Air duct cleaning"} )!,/Confirm the customer/);
 assert.match(serviceBookingError({serviceType:"Residential estimate",serviceAccepted:true})!,/Keep estimates/);
 assert.match(serviceBookingError({serviceType:"Commercial quote",serviceAccepted:true})!,/office review/);
});
import {readFileSync} from "node:fs";
test("manager requires service acceptance on both manual booking and lead conversion, public quote-only alternative works without deposit",()=>{
 const api=readFileSync(new URL("../netlify/functions/manager-api.mts",import.meta.url),"utf8");
 const manager=readFileSync(new URL("../manager/manager.js",import.meta.url),"utf8");
 for(const path of ['path === "jobs" && method === "POST"','convertMatch && method === "POST"']){
  const i=api.indexOf(path);assert.ok(i>0);const block=api.slice(i,i+16000);
  assert.ok(block.indexOf("serviceBookingError({...body,serviceType})")>0);
  assert.ok(block.indexOf("serviceBookingError({...body,serviceType})")<block.indexOf(".insert(customers)"));
 }
 assert.match(manager,/id="bk-service-accepted"/);assert.match(manager,/id="cv-service-accepted"/);
 assert.equal((manager.match(/serviceAccepted:true/g)||[]).length,2);
 for(const name of ["book/index.html","book/review.html","quote.html"]){const html=readFileSync(new URL("../"+name,import.meta.url),"utf8");assert.match(html,/href="\/contact#contact-form"/);}
 const contact=readFileSync(new URL("../contact.html",import.meta.url),"utf8");
 assert.match(contact,/Residential estimates do not require an on-site quote visit or deposit/);assert.match(contact,/data-property-photo-input/);assert.doesNotMatch(contact,/assets\/general-deposit.js/);
});
