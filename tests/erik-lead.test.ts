import test from "node:test";
import assert from "node:assert/strict";
import { authorisedErik, readErikLead } from "../lib/erik-lead.ts";
const sample = {requestId:"12345678-1234-4234-a234-123456789abc",customerName:"Example Customer",phone:"+1 (404) 555-0123",zip:"30297",service:"Carpet cleaning",permission:true};
test("requires the dedicated long token",()=>{const key="a".repeat(48);assert.equal(authorisedErik(key,key),true);assert.equal(authorisedErik("b".repeat(48),key),false);assert.equal(authorisedErik("",""),false);assert.equal(authorisedErik("short","short"),false);});
test("validates and normalizes the lead, ignores injected payment fields",()=>{const data=readErikLead({...sample,source:"website",totalCents:10000,status:"completed",smsMarketingConsent:true});assert.equal(data.phone,"4045550123");assert.equal(data.campaign,"Erik Marketing");assert.equal(data.sourceRef,"erik:"+sample.requestId);assert.equal("totalCents" in data,false);assert.equal("smsMarketingConsent" in data,false);assert.equal("status" in data,false);});
test("rejects missing contact permission and malformed fields",()=>{for(const patch of [{permission:false},{phone:"123"},{zip:"abc"},{service:"unknown"},{requestId:"bad"},{requestedDate:"2026-02-30"},{email:"bad"}])assert.throws(()=>readErikLead({...sample,...patch}));});
