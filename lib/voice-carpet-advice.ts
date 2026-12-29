import {promotionByCode} from "./promotions.ts";
import {ENVMT_CENTS,DEPOSIT_PERCENT,money,STAIN_NOTICE,carpetPromotionFor,finalVoiceConfirmation,type VoiceCallState} from "./voice-agent.ts";
import {cartItems,setVoiceCart,cartPlanningTotal} from "./voice-cart.ts";

export type CarpetAdviceChoice="steam"|"deep"|"deep_pet"|"pet_review"|"assessment";
export interface CarpetAdviceState {phase:"condition"|"choice";choice?:CarpetAdviceChoice}

export const CARPET_ADVICE_EXPLANATION="Routine or lightly soiled carpet usually needs steam cleaning, which includes fiber rinse and deodorizer in the five-room special. Deep cleaning adds shampoo for heavier traffic lanes, embedded soil, greasy buildup or carpet that has gone a long time without cleaning. Pet urine or persistent pet odor needs a separate enzyme treatment; it is not included in ordinary steam cleaning. "+STAIN_NOTICE;
export const CARPET_CONDITION_QUESTION="How is the carpet now: light everyday soil, heavy traffic or embedded dirt, or pet urine or odor?";
export function carpetAdviceQuestion(utterance:string):boolean{
 const t=utterance.toLowerCase().trim();
 if(/\b(?:move[ -]?(?:in|out)|turnover|upholstery|mattress|air ducts?|dryer vent|tile|hard floor)\b/.test(t)&&! /\bcarpet\b/.test(t))return false;
 const deep=/\b(?:deep clean(?:ing)?|deep carpet cleaning|shampoo)\b/.test(t);
 const steam=/\b(?:steam clean(?:ing)?|steam)\b/.test(t);
 if(!deep)return false;
 return /\b(?:how (?:do|can|would|should)|how (?:to|much)|what(?:'s| is| are)|when (?:do|should)|which|difference|compare|do i (?:need|require)|should i|better|recommend|instead of|rather than|vs\.?|versus)\b/.test(t)
   &&(steam||/\b(?:need|recommend|better|when|how (?:do|can|would|should|much)|which)\b/.test(t));
}
export function carpetCondition(utterance:string):CarpetAdviceChoice|null{
 const t=utterance.toLowerCase();
 if(/\b(?:flood|water damage|mold|severe contamination|severe urine|soaked padding|saturated padding|not sure|unsure|don't know)\b/.test(t))return "assessment";
 const noPet=/\b(?:no|without|not any)\s+(?:pet(?:s| urine| odor| stains?)?|urine|odor)\b/.test(t);
 const noHeavy=/\b(?:no|not)\s+(?:heavy|heavily|greasy|embedded)\b/.test(t);
 const pet=!noPet&&/\b(?:pets? (?:urine|odor|stains?|accidents?)|urine|pee|pet smell|odor from pets?|dog (?:pee|urine|odor)|cat (?:pee|urine|odor))\b/.test(t);
 const deep=!noHeavy&&/\b(?:heavy(?: traffic| soil| dirt| buildup)?|heavily|embedded|greasy|grease|neglect(?:ed)?|traffic lanes?|high traffic|very dirty|ground in|ground-in|long time|years|dark traffic|shampoo)\b/.test(t);
 if(deep&&pet)return "deep_pet";
 if(pet)return "pet_review";
 if(deep)return "deep";
 if(/\b(?:light(?:ly)?|routine|everyday|regular|maintenance|not (?:very|too) dirty|moderate|normal|recently cleaned|just dusty)\b/.test(t))return "steam";
 return null;
}
const codeFor=(choice:CarpetAdviceChoice)=>choice==="deep"?"FIVEDEEP":choice==="deep_pet"?"FIVEPET":choice==="steam"?"FIVESTEAM":null;
const descriptions:Record<CarpetAdviceChoice,string>={
 steam:"Steam cleaning is a good starting choice for routine or light soil. The five-room package includes fiber rinse and deodorizer; extra pet treatments are separate.",
 deep:"I would recommend reviewing deep cleaning because the shampoo step is intended for heavier traffic, embedded soil or greasy buildup. It does not guarantee permanent stain removal. Pet enzyme treatment is separate.",
 deep_pet:"Heavy soil plus pet urine or persistent pet odor may benefit from the deep cleaning and enzyme package. The technician confirms fiber suitability and the affected areas before work.",
 pet_review:"Pet urine or persistent pet odor needs separate assessment and a compatible enzyme treatment, even if the rest of the carpet only needs steam cleaning. Ordinary deodorizer is not a substitute.",
 assessment:"I cannot reliably recommend a package without seeing the condition. An office or technician assessment is the safer choice; I can keep your existing request unchanged."
};
export function carpetAdvicePrice(state:VoiceCallState,choice:CarpetAdviceChoice):string{
 const others=cartItems(state).filter(s=>s!=="carpet");
 if(choice==="pet_review")return "Separate enzyme treatment is listed at $65 for a small home, $80 for medium and $120 for larger homes before one order fee; the office confirms affected scope and the combined total.";
 if(choice==="steam" && state.requestedFiveRoomOffer!=="FIVEDEEP"&&state.requestedFiveRoomOffer!=="FIVEPET"){
  const existing=cartPlanningTotal({...state,carpetAdvice:undefined});
  if(existing&&cartItems(state).includes("carpet"))return existing+" This keeps your current service selection.";
 }
 const code=choice==="steam"&&state.carpetAreas&&state.carpetAreas<=3?"CARPET119":codeFor(choice),promo=code&&promotionByCode(code);
 if(!promo)return "";
 if(state.masterSizePending||state.carpetAreas&&state.carpetAreas>5)return "The five-room package will not be quoted for an unverified or larger scope; the office can confirm the applicable price.";
 const total=Math.round(promo.price*100)+ENVMT_CENTS,deposit=Math.ceil(total*DEPOSIT_PERCENT/100);
 if(others.length)return "The standalone five-room package is "+money(total)+" including one environmental fee. This does not price your existing additional services; the office must itemize the entire request without stacking offers.";
 return "For up to "+(code==="CARPET119"?"three":"five")+" standard carpeted areas at one residential address, the published package is "+money(total)+" including the environmental fee, with a "+money(deposit)+" planning deposit. "+(!state.carpetAreas?"Your quantity still needs to be confirmed.":"");
}
export function acceptCarpetAdvice(utterance:string,choice:CarpetAdviceChoice):boolean{
 const t=utterance.trim().toLowerCase();
 if(finalVoiceConfirmation(t)||/^(?:go ahead|please do|do that|add it|select that)[.! ]*$/.test(t))return true;
 if(/\b(?:no|not|without|instead|or|but)\b/.test(t))return false;
 const verb=/^(?:yes[,. ]*)?(?:please )?(?:add|choose|select|book|request|i want|let['’]s do|go with)\s+(.+?)[.! ]*$/i.exec(t);
 if(!verb)return false;
 const selected=verb[1];
 if(choice==="steam")return /^(?:the )?steam(?: cleaning)?$/.test(selected);
 if(choice==="deep")return /^(?:the )?(?:deep(?: cleaning)?|shampoo)$/.test(selected);
 if(choice==="deep_pet")return /^(?:the )?deep(?: cleaning)? (?:with|plus|and) (?:pet treatment|pet enzyme treatment|enzyme treatment)$/.test(selected);
 if(choice==="pet_review")return /^(?:the )?(?:pet|enzyme|pet enzyme)(?: treatment)?(?: assessment)?$/.test(selected);
 return false;
}
export function carpetAdviceRecommendation(state:VoiceCallState,choice:CarpetAdviceChoice):string{
 return descriptions[choice]+" "+carpetAdvicePrice(state,choice)+" "+STAIN_NOTICE+
  (choice==="assessment"?" Would you like to keep your current request unchanged until the condition is assessed?":" Would you like me to request this option? Say yes to select it or no to keep your current request.");
}
export const CARPET_TREATMENT_LABELS:Record<CarpetAdviceChoice,string>={steam:"Steam cleaning",deep:"Deep cleaning with shampoo",deep_pet:"Deep cleaning with pet enzyme treatment",pet_review:"Pet enzyme treatment assessment",assessment:"Condition assessment"};
export function selectCarpetAdvice(state:VoiceCallState,choice:CarpetAdviceChoice):VoiceCallState{
 const previous=cartItems(state),items=previous.includes("carpet")?previous:[...previous,"carpet" as const];
 if(choice==="assessment")return {...state,carpetAdvice:undefined,confirmed:false};
 if(choice==="steam"&&previous.includes("carpet")&&state.requestedFiveRoomOffer!=="FIVEDEEP"&&state.requestedFiveRoomOffer!=="FIVEPET"){
  return {...state,carpetAdvice:undefined,confirmed:false};
 }
 const next=setVoiceCart(state,{items,uncertain:false,removed:false},"carpet cleaning");
 const deep=choice==="deep"||choice==="deep_pet";
 const code=codeFor(choice);
 const unsupported=choice==="pet_review"||items.some(s=>s!=="carpet")&&deep||Boolean(state.carpetAreas&&state.carpetAreas>5&&deep)||state.quoteOnly===true||state.cartUncertain===true;
 // Reuse existing verified five-room package only for a single carpet service.
 // Enzyme in FIVEPET is part of the promotion; petTreatment means extra work.
 const chosen=deep?code as "FIVEDEEP"|"FIVEPET":null;
 return {...next,carpetAdvice:undefined,carpetTreatmentRequested:choice,requestedFiveRoomOffer:chosen,
  promotionCode:unsupported?null:deep?(state.carpetAreas&&state.carpetAreas<=5?chosen:null):state.carpetAreas?carpetPromotionFor(state.carpetAreas)?.code||null:next.promotionCode,
  petTreatment:deep?false:next.petTreatment,quoteOnly:unsupported||next.quoteOnly,
  scheduleCheckedKey:undefined,confirmed:false,fixedScopeConfirmed:false,cartReviewed:false,cartReviewPending:true};
}
