import { serverCallbackUrl } from "@/lib/server-callback-url";

export function redirectUri(): string {
  return serverCallbackUrl(CALLBACK_PATH);
}

export const CALLBACK_PATH = "/plugin-api/opkssh/callback";
