/** Keep numeric data canonical. Only the spoken rendering uses digit words. */
const WORDS=["zero","one","two","three","four","five","six","seven","eight","nine"];
const digitWords:Record<string,string>={zero:"0",oh:"0",o:"0",one:"1",two:"2",three:"3",four:"4",five:"5",six:"6",seven:"7",eight:"8",nine:"9"};
export function spokenDigits(value:string):string{
 return [...value].map(ch=>/\d/.test(ch)?WORDS[Number(ch)]:ch==="-"?"dash":ch.toUpperCase()).join(", ");
}
export function streetNumber(address:string):string|null{
 return address.match(/^(\d{1,6}(?:-?[A-Za-z])?)\b(?=\s)/)?.[1]||null;
}
export function spokenStreet(address:string):string{
 const number=streetNumber(address);return number?spokenDigits(number)+address.slice(number.length):address;
}
export function normalizeLocationNumberPrefix(text:string):string{
 const leading=text.match(/^(?:(?:my |the )?(?:zip(?: code)?|address|street number|house number)(?: is)?\s+|it's\s+|it is\s+)?/i)?.[0]||"";
 const body=text.slice(leading.length);
 // A normal multi-digit house number stays distinct from a numbered street.
 const head=body.match(/^\d{2,6}(?:-?[A-Za-z])?(?=\s|[,.]|$)/);
 if(head)return text;
 const token=/^(\d|zero|oh|o|one|two|three|four|five|six|seven|eight|nine)(?=$|[\s,.-])/i;
 let digits="",rest=body;
 for(let i=0;i<6;i++){
  const found=rest.match(token);if(!found)break;
  digits+=digitWords[found[1].toLowerCase()]??found[1];
  rest=rest.slice(found[0].length);
  const delim=rest.match(/^[\s,.-]+/)?.[0]||"";
  if(!delim||!token.test(rest.slice(delim.length)))break;
  rest=rest.slice(delim.length);
 }
 if(!digits)return text;
 // Only explicit “letter A” or attached letter suffix; an A Street is not
 // silently reinterpreted as an alphanumeric house number.
 const letter=rest.match(/^\s+letter\s+([A-Za-z])\b/i);
 if(letter){digits+=letter[1].toUpperCase();rest=rest.slice(letter[0].length);}
 return leading+digits+rest;
}
export type LocationNumberState={zip:string|null;address:string|null;zipConfirmed?:boolean;streetNumberConfirmed?:boolean};
export function pendingLocationNumber(state:LocationNumberState):"zip"|"street"|null{
 if(state.zip&&!state.zipConfirmed)return "zip";
 if(state.address&&!state.streetNumberConfirmed)return "street";
 return null;
}
export function locationNumberQuestion(state:LocationNumberState):string|null{
 const pending=pendingLocationNumber(state);
 if(pending==="zip")return "I heard ZIP "+spokenDigits(state.zip!)+". Is that correct? Please say yes or no.";
 if(pending==="street"){
  const number=streetNumber(state.address!);
  return number?"I heard street number "+spokenDigits(number)+", at "+state.address!.slice(number.length).trim()+". Is that correct? Please say yes or no.":"I could not verify the street number. Please say the complete street address, with the number one digit at a time.";
 }
 return null;
}
export function locationCorrectionText(text:string):string{
 return text.trim().replace(/^(?:(?:no|incorrect|that's wrong|that is wrong)[,.! ]+|actually[,. ]+|correction[,. ]+|it should be\s+|the correct (?:zip(?: code)?|street number|address) is\s+)/i,"").trim();
}
export function standaloneStreetNumber(text:string):string|null{
 const clean=normalizeLocationNumberPrefix(text).replace(/^(?:(?:my |the )?(?:street number|house number|address)(?: is)?\s+)/i,"").trim().replace(/[.!]$/,"");
 return /^\d{1,6}(?:-?[A-Za-z])?$/.test(clean)?clean:null;
}
