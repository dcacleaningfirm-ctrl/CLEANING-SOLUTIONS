import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

for (const page of ["index.html", "contact.html", "book/index.html"]) {
  test(page + " publishes the exact verified office number without changing visible digits", () => {
    const html = fs.readFileSync(new URL("../" + page, import.meta.url), "utf8");
    assert.match(html, /href="tel:\+14704853123"/);
    assert.match(html, /\(470\) 485-3123/);
    assert.doesNotMatch(html, /href="tel:4704853123"/);
    assert.doesNotMatch(html, /404[-.) ]*716[- ]*2720/);
    if (page !== "book/index.html") assert.match(html, /"telephone": "\+14704853123"/);
  });
}
test("E164 CTA still emits the established office phone dimension", () => {
  const source = fs.readFileSync(new URL("../meta-pixel.js", import.meta.url), "utf8");
  const handler = source.match(/function trackPhoneClicks\(\) \{[\s\S]+?\n  \}/)?.[0];
  assert.ok(handler);
  const capture:any[] = [];
  let click:(e:any)=>void;
  vm.runInNewContext(handler + "\ntrackPhoneClicks()", {
    document: { addEventListener(_name:string, cb:typeof click) { click = cb; }},
    window: { location: { pathname: "/" }, gtag(...args:any[]) {capture.push(args);} },
    marketingParams: (p:any)=>p
  });
  for (const href of ["tel:4704853123", "tel:+14704853123"]) {
    click!({ isTrusted:false, target:{closest:()=>({href, getAttribute:()=>href})} });
  }
  assert.equal(capture.length,2);
  assert.deepEqual(capture.map(x=>[x[1],x[2].phone_number]), [["phone_click","4704853123"],["phone_click","4704853123"]]);
});
