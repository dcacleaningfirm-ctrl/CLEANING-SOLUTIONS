export async function reserveVoiceBooking(callSid:string, claim:(key:string)=>Promise<boolean>):Promise<boolean>{
  if(!/^CA[a-f0-9]{32}$/i.test(callSid)) return false;
  return claim("call:"+callSid.toLowerCase());
}
type SmsResult = {ok:boolean;provider:string|null;providerRef:string|null;error:string|null};
export async function dispatchReservedSms(deps: {
  reserve:()=>Promise<number>; send:()=>Promise<SmsResult>; record:(id:number,result:SmsResult)=>Promise<void>;
}):Promise<{ok:boolean}> {
  try {
    const id=await deps.reserve();
    const result=await deps.send();
    // A provider acceptance must have a reference. This is not delivery confirmation.
    const accepted=result.ok && Boolean(result.providerRef);
    await deps.record(id,{...result,ok:accepted,error:accepted?null:result.error||"Provider acceptance not verified; do not automatically resend."});
    return {ok:accepted};
  } catch {return {ok:false};}
}
