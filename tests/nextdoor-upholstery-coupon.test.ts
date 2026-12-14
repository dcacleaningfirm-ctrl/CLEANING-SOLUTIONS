import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("the DCA-branded Nextdoor coupon has one shareable short link", () => {
  const netlify = read("netlify.toml");
  const redirect = netlify.match(/\[\[redirects\]\]\s*from = "\/nextdoor-upholstery"[^]*?(?=\[\[|$)/)?.[0];
  assert.ok(redirect);
  assert.match(redirect, /to = "\/book\/upholstery\?code=NEXTDOOR10&utm_source=nextdoor&utm_medium=organic&utm_campaign=nextdoor_upholstery_10"/);
  assert.match(redirect, /status = 302/);
});

test("the coupon is not advertised on the website or listed in the sitemap", () => {
  for (const file of ["index.html", "promotions.html", "upholstery-cleaning.html", "sitemap.xml"]) {
    const page = read(file);
    assert.doesNotMatch(page, /nextdoor-upholstery|NEXTDOOR10|Nextdoor (?:neighbor|upholstery)/i, `${file} advertises the coupon`);
  }
});

test("the gold-and-black DCA coupon design is present and responsive", () => {
  const css = read("assets/styles.css");
  assert.match(css, /\.nextdoor-coupon\s*\{/);
  assert.match(css, /border: 2px solid var\(--gold\)/);
  assert.match(css, /linear-gradient\(145deg, #080808/);
  assert.match(css, /\.button-gold\s*\{/);
  assert.match(css, /\.nextdoor-coupon-applied\s*\{/);
});

test("the booking flow carries and displays the coupon without stacking", () => {
  const site = read("assets/site.js");
  const upholstery = read("book/upholstery.html");
  assert.match(site, /draft\.coupon_code = nextdoorCoupon\.code/);
  assert.match(site, /if \(promoBox\.checked\) draft\.coupon_code = ""/);
  assert.match(site, /nextdoorCoupon\.discountPercent \/ 100/);
  assert.match(site, /setHidden\("promotion_code", activeCode\)/);
  assert.match(upholstery, /data-nextdoor-coupon-applied hidden/);
  assert.match(upholstery, /This coupon cannot be combined with another offer/);
});

test("coupon terms exclude add-ons and other offers", () => {
  const pricing = read("data/pricing.js");
  assert.match(pricing, /optional treatments remain at their regular prices/i);
  assert.match(pricing, /Cannot be combined with UPHOLSTERY199 or another promotion or coupon/);
});
