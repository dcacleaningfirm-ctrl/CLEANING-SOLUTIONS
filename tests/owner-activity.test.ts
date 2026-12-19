import test from "node:test";
import assert from "node:assert/strict";
import { ownerMutationActivity } from "../lib/owner-activity.ts";
test("owner activity covers invoice and field payment link, notes, customer, commercial and crew changes",()=>{
 for (const [method,path] of [["POST","jobs/123/invoice/payment-link"],["POST","jobs/123/notes"],["PUT","jobs/123/items"],["PATCH","customers/17"],["PATCH","commercial/orders/1"],["POST","crew"],["POST","leads/123/notes"]]) assert.ok(ownerMutationActivity(method,path),path);
});
test("read-only, already notified, and authentication operations do not duplicate push",()=>{
 for(const [method,path] of [["GET","jobs/123/invoice"],["POST","jobs/123/payments"],["POST","jobs"],["PATCH","jobs/123"],["POST","leads/123/convert"],["POST","leads"],["PATCH","leads/123"],["POST","logout"],["POST","pin"],["POST","route"]]) assert.equal(ownerMutationActivity(method,path),null,path);
});
