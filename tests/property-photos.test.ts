import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { runInNewContext } from "node:vm";
import { validPropertyJpeg, stagePropertyPhotos, claimPropertyPhotos, propertyPhotoCount, readPropertyPhoto, cleanExpiredPropertyPhotos, PENDING_PHOTO_MS, photoReference, propertyPhotosEnabled, isPropertyPhotoForm, cleanOrphanedPropertyPhotos, removeLeadPropertyPhotos, attachImportedPropertyPhotos } from "../lib/property-photos.ts";
registerHooks({resolve(specifier,context,next){if(context.parentURL?.includes("/netlify/functions/")&&specifier.startsWith(".")&&specifier.endsWith(".js"))return next(specifier.slice(0,-3)+".ts",context);return next(specifier,context);}});
const {uploadPropertyPhotos}=await import("../netlify/functions/property-photo-upload.mts");
const photo=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAKAAoDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDJooor6U+bP//Z","base64");
const contact={phone:"4045550100",email:"synthetic@example.invalid"};
const requestRef="booking_0123456789abcdef";
const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),"utf8");
function storeHarness(){
 const map=new Map<string,any>();
 const store:any={
  async set(key:string,data:any,opts:any={}){if(opts.onlyIfNew&&map.has(key))return {modified:false};map.set(key,{data,metadata:opts.metadata||{}});return {modified:true};},
  async setJSON(key:string,data:any,opts:any={}){return store.set(key,data,opts);},
  async get(key:string){return map.get(key)?.data??null;},
  async getWithMetadata(key:string){return map.get(key)??null;},
  async getMetadata(key:string){const r=map.get(key);return r?{metadata:r.metadata}:null;},
  async delete(key:string){map.delete(key);},
  async *list({prefix}:any){yield {blobs:[...map.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))};},
 };
 return {map,store};
}
test("JPEG uses actual image markers and validates dimensions, length, format and metadata",()=>{
 assert.equal(validPropertyJpeg(photo),true);
 assert.equal(validPropertyJpeg(Buffer.from("not an image")),false);
 assert.equal(validPropertyJpeg(photo.subarray(0,photo.length-2)),false);
 const exif=Buffer.concat([photo.subarray(0,2),Buffer.from([255,225,0,8,69,120,105,102,0,0]),photo.subarray(2)]);
 assert.equal(validPropertyJpeg(exif),false);
 const large=Buffer.from(photo);const sof=large.indexOf(Buffer.from([255,192]));large[sof+5]=0x7f;
 assert.equal(validPropertyJpeg(large),false);
});
test("staged batch is private, owned by a single matching lead and retry-safe",async()=>{
 const h=storeHarness(); const staged=await stagePropertyPhotos({files:[photo,photo],...contact,requestRef},h.store,10);
 const ref=photoReference(staged.token,staged.requestRef)!;
 assert.match(staged.token,/^[a-f0-9]{64}$/);
 assert.deepEqual(Object.keys(staged).sort(),["count","requestRef","token"]);
 assert.equal(await propertyPhotoCount(101,h.store),0);
 await assert.rejects(claimPropertyPhotos(ref,{leadId:101,...contact,email:"other@example.invalid"},h.store,11),/does not match/);
 await assert.rejects(claimPropertyPhotos({...ref,requestRef:"other_0123456789abcdef"},{leadId:101,...contact},h.store,11),/does not match/);
 const claims=await Promise.allSettled([claimPropertyPhotos(ref,{leadId:101,...contact},h.store,12),claimPropertyPhotos(ref,{leadId:102,...contact},h.store,12)]);
 assert.equal(claims.filter(c=>c.status==="fulfilled").length,1);
 const winner=claims[0].status==="fulfilled"?101:102, loser=winner===101?102:101;
 assert.equal(await propertyPhotoCount(winner,h.store),2);
 assert.equal(await propertyPhotoCount(loser,h.store),0);
 assert.equal(await claimPropertyPhotos(ref,{leadId:winner,...contact},h.store,13),2);
 assert.deepEqual(Buffer.from((await readPropertyPhoto(winner,1,h.store))!),photo);
 assert.equal(await readPropertyPhoto(loser,0,h.store),null);
 assert.equal(await readPropertyPhoto(winner,2,h.store),null);
 assert.equal([...h.map.keys()].some(k=>k.startsWith("pending/")),false);
 assert.equal([...h.map.keys()].some(k=>k.includes(staged.token)),false);
});
test("daily cleanup removes abandoned data; expired and over-count uploads cannot attach",async()=>{
 const h=storeHarness();const stage=await stagePropertyPhotos({files:[photo],...contact,requestRef},h.store,10);
 await assert.rejects(claimPropertyPhotos(photoReference(stage.token,stage.requestRef),{leadId:20,...contact},h.store,10+PENDING_PHOTO_MS+1),/expired/);
 assert.equal(await cleanExpiredPropertyPhotos(h.store,10+PENDING_PHOTO_MS+1),1);
 assert.equal(h.map.size,0);
 await assert.rejects(stagePropertyPhotos({files:[photo,photo,photo,photo],...contact,requestRef},h.store));
});
test("synthetic multipart request validates origin, flags and binary upload without a public read route",async()=>{
 const h=storeHarness();
 const payload=()=>{const f=new FormData();f.append("phone",contact.phone);f.append("email",contact.email);f.append("requestRef",requestRef);f.append("photos",new Blob([photo],{type:"image/jpeg"}),"photo.jpg");return f;};
 const make=(origin:string)=>new Request("https://www.dcacleaningsolutions.com/api/property-photos",{method:"POST",headers:{origin},body:payload()});
 assert.equal((await uploadPropertyPhotos(make("https://other.invalid"),(input)=>stagePropertyPhotos(input,h.store))).status,403);
 const ok=await uploadPropertyPhotos(make("https://www.dcacleaningsolutions.com"),(input)=>stagePropertyPhotos(input,h.store));
 assert.equal(ok.status,201);const result=await ok.json();
 assert.equal(result.count,1);assert.equal(result.url,undefined);
 assert.equal((await uploadPropertyPhotos(new Request("https://www.dcacleaningsolutions.com/api/property-photos"),(input)=>stagePropertyPhotos(input,h.store))).status,405);
});
test("client re-encodes images before upload and keeps the no-photo flow optional",async()=>{
 const selected=new File([photo],"synthetic.jpg",{type:"image/jpeg"});
 const input={files:[selected]};const status={textContent:""}; const elements={phone:{value:contact.phone},email:{value:contact.email},property_photo_token:{value:""},property_photo_ref:{value:""}};
 const form:{elements:any,querySelector:(sel:string)=>any}={elements,querySelector(sel){return sel.includes("input")?input:status;}};
 let sent:FormData|undefined; let canvasCount=0;
 const document={readyState:"complete",querySelectorAll(){return[];},createElement(){canvasCount++;return {getContext(){return {fillRect(){},drawImage(){},fillStyle:""};},toBlob(cb:Function){cb(new Blob([photo],{type:"image/jpeg"}));}};}};
 const window:any={crypto:{randomUUID(){return requestRef;}},createImageBitmap:async()=>({width:10,height:10,close(){}})};
 runInNewContext(read("assets/property-photos.js"),{window,document,WeakMap,FormData,Blob,fetch:async (_url:string,opts:any)=>{sent=opts.body;return {ok:true,json:async()=>({token:"d".repeat(64),requestRef,count:1})};}});
 const result=await window.DCAPropertyPhotos.prepare(form);
 assert.equal(canvasCount,1);assert.equal(result.token,"d".repeat(64));assert.equal((sent!.get("photos") as File).name,"property-1.jpg");
 assert.equal(elements.property_photo_token.value,result.token);
 input.files=[];assert.equal(await window.DCAPropertyPhotos.prepare(form),null);
 assert.equal(elements.property_photo_token.value,"");
});
test("all shared customer intake entry points have optional photo picker and office-only protected read routes",()=>{
 for(const path of ["contact.html","quote.html","carpet199.html","book/review.html","move-cleaning-specials.html","move-in-move-out-cleaning.html"]){
  const source=read(path);assert.match(source,/data-property-photo-input/);assert.match(source,/Property photos \(optional\)/);assert.match(source,/property-photos\.js/);
 }
 const manager=read("netlify/functions/manager-api.mts");
 assert.match(manager,/!allows\("leads"\) \|\| !allows\("dashboard"\)/);
 assert.match(manager,/!allows\("jobs"\) \|\| !allows\("dashboard"\)/);
 assert.match(manager,/and\(eq\(leads.id,leadId\),eq\(leads.jobId,jobId\),isNotNull\(leads.customerId\)\)/);
 assert.match(manager,/private, no-store/);
 const server=read("netlify/functions/web-booking-deposit.mts");
 assert.match(server,/photos\.requestRef !== bookingRef/);assert.match(server,/await attachPhotos\(intake.lead.id/);
 assert.match(read("netlify/functions/submission-created.mts"),/adapter\(photoForm \? safeData/);
 assert.match(read("netlify/functions/property-photo-cleanup.mts"),/!propertyPhotosEnabled\(context\)/);
});

test("only a trusted published canonical production invocation can touch photo storage",()=>{
 const site={id:"6905ad23-aaa9-4710-af39-cac89636bb92"};
 assert.equal(propertyPhotosEnabled({site,deploy:{context:"production",published:true}}),true);
 for(const context of ["deploy-preview","branch-deploy","dev","production"]) assert.equal(propertyPhotosEnabled({site,deploy:{context,published:false}}),false);
 assert.equal(propertyPhotosEnabled({site,deploy:{context:"deploy-preview",published:true}}),false);
 assert.equal(propertyPhotosEnabled({site:{id:"2a85dacb-2cd2-440e-8732-84783a0f0e4c"},deploy:{context:"production",published:true}}),false);
 assert.equal(propertyPhotosEnabled(undefined),false);
 assert.equal(propertyPhotosEnabled({site}),false);
 assert.equal(isPropertyPhotoForm("contact"),true);
 assert.equal(isPropertyPhotoForm("quick-estimate"),true);
 assert.equal(isPropertyPhotoForm("hvac-repair-maintenance"),false);
 for(const path of ["netlify/functions/property-photo-upload.mts","netlify/functions/property-photo-cleanup.mts","netlify/functions/manager-api.mts","netlify/functions/web-booking-deposit.mts","netlify/functions/submission-created.mts"]) assert.match(read(path),/propertyPhotosEnabled\(/);
});
test("orphan cleanup scopes erasures to missing or detached lead and never touches pending batch",async()=>{
 const h=storeHarness();
 for(const id of [101,102,103]) {
   const staged=await stagePropertyPhotos({files:[photo],...contact,requestRef},h.store,10);
   await claimPropertyPhotos(photoReference(staged.token,staged.requestRef),{leadId:id,...contact},h.store,11);
 }
 await stagePropertyPhotos({files:[photo],...contact,requestRef},h.store,12);
 await assert.rejects(cleanOrphanedPropertyPhotos(async()=>{throw new Error("db offline")},h.store));
 assert.equal(await propertyPhotoCount(102,h.store),1);
 assert.equal(await cleanOrphanedPropertyPhotos(async()=>new Set([101]),h.store),2);
 assert.equal(await propertyPhotoCount(101,h.store),1);
 assert.equal(await propertyPhotoCount(102,h.store),0);
 assert.equal(await propertyPhotoCount(103,h.store),0);
 assert.equal([...h.map.keys()].filter(k=>k.startsWith("pending/")).length,1);
 await removeLeadPropertyPhotos(101,h.store);
 assert.equal(await propertyPhotoCount(101,h.store),0);
});
test("malformed photo metadata cannot prevent normal lead intake and retry stays linked",()=>{
 const submission=read("netlify/functions/submission-created.mts"), retry=read("lib/lead-intake.ts");
 assert.ok(submission.indexOf("await ingestLead(draft)")<submission.indexOf("await attachImportedPropertyPhotos("));
 assert.match(submission,/photoAttachmentFailed=await attachImportedPropertyPhotos/);
 assert.match(submission,/leadId:result.lead.id,payload:data/);
 assert.match(retry,/if \(photoTools && failure.leadId\)/);
 assert.match(retry,/property photos need attention/);
 for(const path of ["netlify/functions/delete-customer.mts","netlify/functions/manager-cleanup.mts"]) assert.match(read(path),/await removeLeadPropertyPhotos\(/);
});

test("post-import photo handling reports malformed tokens and expired batches without failing the inquiry",async()=>{
 const h=storeHarness(), binding={leadId:101,customerId:22,...contact};
 let logged=0, claimed=0;
 const record=async()=>{logged++};
 const claim:typeof claimPropertyPhotos=async(ref,b)=>{claimed++;return claimPropertyPhotos(ref,b,h.store,11)};
 assert.equal(await attachImportedPropertyPhotos({...binding,token:"malformed",requestRef},record,claim),true);
 assert.equal(logged,1);assert.equal(claimed,0);
 assert.equal(await attachImportedPropertyPhotos({...binding,token:"",requestRef:""},record,claim),false);
 assert.equal(logged,1);assert.equal(claimed,0);
 assert.equal(await attachImportedPropertyPhotos({...binding,token:"e".repeat(64),requestRef},record,claim),true);
 assert.equal(logged,2);assert.equal(claimed,1);
 const staged=await stagePropertyPhotos({files:[photo],...contact,requestRef},h.store,10);
 assert.equal(await attachImportedPropertyPhotos({...binding,token:staged.token,requestRef},record,claim),false);
 assert.equal(logged,2);assert.equal(await propertyPhotoCount(101,h.store),1);
});
