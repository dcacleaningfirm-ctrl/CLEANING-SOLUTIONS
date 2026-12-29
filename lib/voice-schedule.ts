/** Calendar checks only. No GPS, paid routing or inferred van location. */
export const VOICE_TRAVEL_BUFFER_MINUTES=60;
export const VOICE_WINDOWS=["morning","afternoon","late_afternoon"] as const;
export type ScheduleWindow=typeof VOICE_WINDOWS[number];
export const VOICE_OPEN_MINUTE=9*60;
export const VOICE_CLOSE_MINUTE=18*60;
export function windowForMinute(minute:number):ScheduleWindow|null{
 if(!Number.isInteger(minute)||minute<VOICE_OPEN_MINUTE||minute>=VOICE_CLOSE_MINUTE)return null;
 return minute<12*60?"morning":minute<16*60?"afternoon":"late_afternoon";
}
export function minuteLabel(minute:number):string{
 const hour=Math.floor(minute/60);return (hour%12||12)+":"+String(minute%60).padStart(2,"0")+" "+(hour<12?"AM":"PM");
}
export function legacyWindowMinute(window:ScheduleWindow):number{return window==="morning"?540:window==="afternoon"?780:960;}
export function fitsOperatingHours(minute:number,durationMinutes:number):boolean{
 return windowForMinute(minute)!==null && Number.isFinite(durationMinutes) && durationMinutes>0 && minute+durationMinutes<=VOICE_CLOSE_MINUTE;
}
export function candidateMinutes(durationMinutes:number):number[]{
 const result:number[]=[];
 for(let minute=VOICE_OPEN_MINUTE;fitsOperatingHours(minute,durationMinutes);minute+=30)result.push(minute);
 return result;
}
export function atlantaDate(date:Date):string{
 return new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
}
export function isSameDayAppointment(at:Date,now=new Date()):boolean{return atlantaDate(at)===atlantaDate(now);}
export function preferredVoiceTime(text:string):{window:ScheduleWindow|null;preference:string|null}|null{
 const t=text.trim().toLowerCase();

 const words:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
 const match=t.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::(\d{2}))?\s*([ap])\.?\s*m\.?\b/);
 if(!match){if(/\blate afternoon\b/.test(t))return {window:"late_afternoon",preference:"4 PM"};if(/\bafternoon\b/.test(t))return {window:"afternoon",preference:"1 PM"};if(/\bmorning\b/.test(t))return {window:"morning",preference:"9 AM"};return null;}
 const hour=Number(match[1])||words[match[1]],minute=Number(match[2]||0);
 if(hour<1||hour>12||minute<0||minute>59)return null;
 const h=hour%12+(match[3]==="p"?12:0);
 const window=windowForMinute(h*60+minute);
 return {window,preference:hour+":"+String(minute).padStart(2,"0")+" "+match[3].toUpperCase()+"M"};
}
export type CalendarStop={at:Date;durationMinutes:number;crewId:number|null};
export function calendarBounds(at:Date,durationMinutes:number,bufferMinutes=VOICE_TRAVEL_BUFFER_MINUTES):{start:Date;end:Date}{
 const buffer=bufferMinutes*60_000;return {start:new Date(at.getTime()-buffer),end:new Date(at.getTime()+durationMinutes*60_000+buffer)};
}
export function calendarClashes(input:{at:Date;durationMinutes:number;stops:CalendarStop[];crewId:number|null;capacity:number;bufferMinutes?:number}):boolean{
 const bounds=calendarBounds(input.at,input.durationMinutes,input.bufferMinutes);
 const start=bounds.start.getTime(),end=bounds.end.getTime();
 const count=input.stops.filter(stop=>(!input.crewId||!stop.crewId||stop.crewId===input.crewId)&&stop.at.getTime()<end&&stop.at.getTime()+stop.durationMinutes*60_000>start).length;
 return count>=Math.max(1,input.crewId?1:input.capacity);
}
/** Future calendar windows only; actual route/vehicle availability still requires office confirmation. */
export function candidateDays(preferredDate:string,now=new Date()):string[]{
 const date=new Date(preferredDate+"T12:00:00Z");if(Number.isNaN(date.getTime()))return [];
 const out:string[]=[];
 for(let i=0;i<4;i++){const d=new Date(date.getTime()+i*86400_000);const y=d.toISOString().slice(0,10);if(d.getUTCDay()!==0&&y>atlantaDate(now)&&d.getTime()<=now.getTime()+60*86400_000)out.push(y);}
 return out;
}
