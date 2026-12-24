import test from "node:test";
import assert from "node:assert/strict";
import retired from "../netlify/functions/create-payment.mts";
test("retired direct payment endpoint cannot initiate a card charge",async()=>{
 const prior=globalThis.fetch;
 globalThis.fetch=async()=>{throw Error("unexpected provider call")};
 try {const result=await retired(new Request("https://www.dcacleaningsolutions.com/api/create-payment",{method:"POST",body:JSON.stringify({token:"fake",amount:100})}));
 assert.equal(result.status,410);
 assert.match((await result.json()).error,/secure booking/);
 } finally{globalThis.fetch=prior}
});
