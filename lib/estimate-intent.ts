// A price inquiry is not authorization to reserve a crew. Explicit requests
// for a quote remain estimate-only for the call; office can book after acceptance.
export function remoteEstimateIntent(value:string):boolean{
 const v=value.toLowerCase().trim();
 if(/\b(?:accept(?:ed)?|approve(?:d)?|agreed to|ready to book|go ahead with)\b.{0,35}\b(?:quote|estimate)\b/.test(v)) return false;
 if(/\b(?:just|only)\s+(?:need|want|looking for)?\s*(?:a |the )?price\b|\b(?:come out|come by|come over|visit)\b.{0,55}\b(?:look at|take a look|see how much|see what it costs|price it)\b/.test(v)) return true;
 return /\b(?:estimate|quotation|quote)\b/.test(v) &&
  (/\b(?:need|want|like|have|looking for|get|give|send|request|provide|schedule|come out|come by|come over|just|only|for|can you|can i|could you|could i|would you|in[- ]person|on[- ]site|free)\b/.test(v)||/^(?:an? |the )?(?:estimate|quote|quotation)[.!? ]*$/.test(v));
}
export function serviceBookingError(body:{serviceAccepted?:unknown;serviceType?:unknown}):string|null{
 if(typeof body.serviceType==="string" && /\b(?:estimate|quotation|quote)\b/i.test(body.serviceType))
  return "Keep estimates in Leads or Office Tasks. Residential estimates are remote; commercial site assessments require office review. Do not create a cleaning job for an estimate.";
 if(body.serviceAccepted!==true) return "Confirm the customer accepted the service scope and total and wants the actual service appointment. Estimate-only requests stay in Leads; commercial site assessments are office-reviewed.";
 return null;
}
