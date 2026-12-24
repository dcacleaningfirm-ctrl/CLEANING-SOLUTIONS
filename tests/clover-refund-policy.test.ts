import test from "node:test";
import assert from "node:assert/strict";
import {confirmedRefundAmount,pendingChargeEvidence} from "../lib/clover-refund-policy.ts";
test("refund evidence must match original Clover USD capture, exact amount and explicit cumulative refund",()=>{
 const e={chargeId:"C1",amountCents:5000}; const c={id:"C1",currency:"usd",amount:5000,amount_refunded:1000};
 assert.equal(confirmedRefundAmount(c,e),1000);
 assert.equal(confirmedRefundAmount({...c,amount_refunded:0},e),0);
 for(const x of [{id:"C2"},{currency:"cad"},{amount:4999},{amount_refunded:5001},{amount_refunded:-100},{amount_refunded:undefined},{amount_refunded:2.5}]) assert.equal(confirmedRefundAmount({...c,...x},e),null);
});

test("pending recovery requires original reference and explicit zero cumulative refund even with known provider ID",()=>{
  const expected={chargeId:"C1",amountCents:5000,externalReference:"D1Abc"};
  const charge={id:"C1",currency:"usd",amount:5000,amount_refunded:0,external_reference_id:"D1Abc",status:"succeeded",captured:true,paid:true};
  assert.equal(pendingChargeEvidence(charge,200,expected),"confirmed");
  assert.equal(pendingChargeEvidence({...charge,amount_refunded:1000},200,expected),"refunded_capture");
  assert.equal(pendingChargeEvidence({...charge,amount_refunded:5000},200,expected),"refunded_capture");
  for(const override of [{external_reference_id:"elsewhere"},{external_reference_id:undefined},{id:"C2"},{amount:4999},{amount_refunded:undefined},{paid:false},{status:"failed"}])
    assert.equal(pendingChargeEvidence({...charge,...override},200,expected),"unverified");
  assert.equal(pendingChargeEvidence(charge,500,expected),"unverified");
  assert.equal(pendingChargeEvidence(charge,200,{...expected,externalReference:undefined}),"unverified");
});