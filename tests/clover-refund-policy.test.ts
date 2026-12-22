import test from "node:test";
import assert from "node:assert/strict";
import {confirmedRefundAmount} from "../lib/clover-refund-policy.ts";
test("refund evidence must match original Clover USD capture, exact amount and explicit cumulative refund",()=>{
 const e={chargeId:"C1",amountCents:5000}; const c={id:"C1",currency:"usd",amount:5000,amount_refunded:1000};
 assert.equal(confirmedRefundAmount(c,e),1000);
 assert.equal(confirmedRefundAmount({...c,amount_refunded:0},e),0);
 for(const x of [{id:"C2"},{currency:"cad"},{amount:4999},{amount_refunded:5001},{amount_refunded:-100},{amount_refunded:undefined},{amount_refunded:2.5}]) assert.equal(confirmedRefundAmount({...c,...x},e),null);
});
