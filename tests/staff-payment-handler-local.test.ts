import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
let available=true;
try { import.meta.resolve("@electric-sql/pglite"); import.meta.resolve("esbuild"); } catch {available=false;}
test("optional synthetic real manager route: staff concurrency, duplicate keys, custom replay, and alerts", {skip:!available,timeout:60000},()=>{
  const result=spawnSync(process.execPath,[fileURLToPath(new URL("./fixtures/staff-payment-handler-local.mjs",import.meta.url))],{encoding:"utf8",timeout:55000,cwd:fileURLToPath(new URL("../",import.meta.url))});
  assert.equal(result.status,0,result.stdout+"\n"+result.stderr);
  assert.match(result.stdout,/Synthetic real-handler manual concurrency/);
});
