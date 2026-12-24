import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("manually logged call source and intake channel are independent",()=>{
 const api=readFileSync(new URL("../netlify/functions/manager-api.mts",import.meta.url),"utf8");
 const app=readFileSync(new URL("../manager/manager.js",import.meta.url),"utf8");
 assert.match(api,/leads\.source\} = 'phone' or \$\{leads\.formName\} = 'manual-call'/);
 assert.match(api,/formName: isCall \? "manual-call" : "manual-request"/);
 assert.match(api,/genericAdapter\(\{ \.\.\.body, formName: isCall/);
 assert.match(app,/callMode: callMode === true/);
 assert.match(app,/Marketing source \(only when confirmed\)/);
 assert.match(api,/isCall && String\(body\.phone/);
});
