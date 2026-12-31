import { getCurrentSettingValue } from "../database/repositories/factory.js";

export const SIGN_IN_MESSAGE_KEY = "sign_in_message";
export const MAX_SIGN_IN_MESSAGE = 500;

/** Plain text only: line breaks stay, control and direction characters go. */
export function cleanSignInMessage(text: string): string {
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/\t/g, " ")
    .replace(/(?!\n)[\p{Cc}\p{Bidi_Control}]/gu, "")
    .trim();
}

export function getSignInMessage(): string {
  return getCurrentSettingValue(SIGN_IN_MESSAGE_KEY) ?? "";
}
