import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {preferredVoiceTime,calendarClashes,isSameDayAppointment,candidateDays,candidateMinutes,fitsOperatingHours} from "../lib/voice-schedule.ts";
import {newVoiceCall,applyVoicePatch,nextVoiceQuestion,appointmentTime,appointmentTimeLabel} from "../lib/voice-agent.ts";
import {contactReviewQuestion,applyContactReview} from "../lib/voice-cart.ts";
test("exact preferred time precedes location; arbitrary starts and minutes are not silently rounded",()=>{
 let s=applyVoicePatch(newVoiceCall("CA-local",""),{customerName:"James Test",service:"carpet",carpetAreas:5,petTreatment:false});
 assert.match(nextVoiceQuestion(s)||"",/ready to book/);
 s={...s,bookingIntentConfirmed:true};
 assert.match(nextVoiceQuestion(s)||"",/specific date/);
 s=applyVoicePatch(s,{requestedDate:"2027-01-05",requestedWindow:"morning"},new Date(),"January 5 at 10:15 AM");
 assert.equal(s.requestedWindow,"morning");assert.equal(s.requestedMinute,615);assert.equal(s.preferredTimeText,"10:15 AM");
 assert.equal(appointmentTime(s)?.toISOString(),"2027-01-05T15:15:00.000Z");
 assert.equal(appointmentTimeLabel(s),"10:15 AM");
 assert.match(nextVoiceQuestion(s)||"",/ZIP/);
 assert.deepEqual(preferredVoiceTime("1 PM"),{window:"afternoon",preference:"1:00 PM"});
 assert.deepEqual(preferredVoiceTime("morning at 10 AM"),{window:"morning",preference:"10:00 AM"});
 assert.deepEqual(preferredVoiceTime("8 AM"),{window:null,preference:"8:00 AM"});
 s=applyVoicePatch(s,{requestedWindow:"afternoon"},new Date(),"2:45 PM");assert.equal(s.requestedWindow,"afternoon");assert.equal(s.requestedMinute,885);
 assert.equal(appointmentTime(s)?.toISOString(),"2027-01-05T19:45:00.000Z");
});
test("no three-appointment day cap: two verified capacity lanes can fit four or more spaced bookings",()=>{
 const day="2027-01-05T";
 const stops:{at:Date;durationMinutes:number;crewId:number|null}[]=[];
 for(const [hour,crew] of [["14",1],["14",2],["17",1],["17",2],["20",1],["20",2]] as const){
  const at=new Date(day+hour+":00:00Z");
  assert.equal(calendarClashes({at,durationMinutes:120,stops,crewId:crew,capacity:2}),false);
  stops.push({at,durationMinutes:120,crewId:crew});
 }
 assert.equal(stops.length,6);
 const pooled:typeof stops=[];
 for(const hour of ["14","14","17","17","20","20"]){
  const at=new Date(day+hour+":00:00Z");
  assert.equal(calendarClashes({at,durationMinutes:120,stops:pooled,crewId:null,capacity:2}),false);
  pooled.push({at,durationMinutes:120,crewId:null});
 }
 assert.equal(calendarClashes({at:new Date(day+"17:00:00Z"),durationMinutes:120,stops:pooled,crewId:null,capacity:2}),true);
 assert.equal(calendarClashes({at:new Date(day+"15:00:00Z"),durationMinutes:120,stops,crewId:1,capacity:2}),true);
 assert.equal(fitsOperatingHours(16*60,120),true);
 assert.equal(fitsOperatingHours(16*60+1,120),false);
 assert.equal(fitsOperatingHours(8*60,120),false);
 assert.ok(candidateMinutes(120).length>3);
 assert.ok(candidateMinutes(120).includes(10*60+30));
 assert.ok(!candidateMinutes(120).includes(16*60+30));
});
test("adjacent booked calendar guard rejects overlap or insufficient travel buffer; spaced opening passes calendar only",()=>{
 const at=new Date("2027-01-05T18:00:00Z"),base={at,durationMinutes:120,crewId:1,capacity:1};
 const stop=(when:string,minutes:number,crewId:number|null=1)=>({at:new Date(when),durationMinutes:minutes,crewId});
 assert.equal(calendarClashes({...base,stops:[stop("2027-01-05T17:00:00Z",60)]}),true);
 assert.equal(calendarClashes({...base,stops:[stop("2027-01-05T16:00:00Z",90)]}),true);
 assert.equal(calendarClashes({...base,stops:[stop("2027-01-05T16:00:00Z",60)]}),false);
 assert.equal(calendarClashes({...base,stops:[stop("2027-01-05T20:30:00Z",60,null)]}),true);
 assert.equal(calendarClashes({...base,stops:[stop("2027-01-05T18:00:00Z",120,2)]}),false);
});
test("same-day local timezone and alternative date filters fail closed",()=>{
 const now=new Date("2027-01-05T02:00:00Z");
 assert.equal(isSameDayAppointment(new Date("2027-01-04T22:00:00Z"),now),true);
 assert.equal(isSameDayAppointment(new Date("2027-01-05T15:00:00Z"),now),false);
 assert.deepEqual(candidateDays("2027-01-04",now),["2027-01-05","2027-01-06","2027-01-07"]);
 const impl=readFileSync(new URL("../lib/voice-booking.ts",import.meta.url),"utf8");
 assert.match(impl,/isSameDayAppointment.*officeReview:true/);
 assert.match(impl,/calendarBounds\(at,durationMinutes\)/);
 assert.match(impl,/or\(eq\(jobs.assignedTo, assignedTo\),isNull\(jobs.assignedTo\)\)/);
 assert.doesNotMatch(impl,/computeRoute\(/);
});
test("same-day office review captures street and exact preferred time before callback",()=>{
 let s={...newVoiceCall("CA-local","+14045550101"),sameDayRequested:true,requestedDate:"2027-01-05",zip:"30303",zipConfirmed:true,city:"Atlanta"};
 assert.match(contactReviewQuestion(s)||"",/street address/);
 s=applyContactReview(s,"1 Fictional Street")!;
 assert.match(contactReviewQuestion(s)||"",/street number one/);s={...s,streetNumberConfirmed:true};
 assert.match(contactReviewQuestion(s)||"",/specific time/);
 s=applyContactReview(s,"10 AM")!;assert.equal(s.preferredTimeText,"10:00 AM");assert.equal(s.requestedWindow,"morning");
 assert.match(contactReviewQuestion(s)||"",/callback/);
});
