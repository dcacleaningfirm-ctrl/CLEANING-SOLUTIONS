import twilio from "twilio";

export function officeLine() {
  const employeeId = Number(process.env.DCA_OFFICE_IPHONE_EMPLOYEE_ID);
  const number = process.env.DCA_OFFICE_IPHONE_INBOUND_NUMBER || "";
  if (!Number.isSafeInteger(employeeId) || employeeId < 1 || !/^\+[1-9]\d{7,14}$/.test(number)) return null;
  return {employeeId, number, identity: "dca_office_" + employeeId};
}

export function incomingVoiceToken(identity: string) {
  const account = process.env.TWILIO_ACCOUNT_SID;
  const key = process.env.TWILIO_VOICE_API_KEY_SID;
  const secret = process.env.TWILIO_VOICE_API_KEY_SECRET;
  const credential = process.env.TWILIO_IOS_PUSH_CREDENTIAL_SID;
  if (!account || !key || !secret || !credential) return null;
  const Token = twilio.jwt.AccessToken;
  const token = new Token(account, key, secret, {identity, ttl: 600});
  token.addGrant(new Token.VoiceGrant({incomingAllow:true, pushCredentialSid:credential}));
  return token.toJwt();
}
