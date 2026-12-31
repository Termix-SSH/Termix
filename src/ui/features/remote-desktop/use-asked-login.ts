import { useState } from "react";
import type { PromptedLogin } from "./RemoteLoginPrompt";

/**
 * The login prompt, when the host asks on each connect or the server says the
 * saved login has no password.
 */
export function useAskedLogin(
  always: boolean,
  hostDomain: string | undefined,
  withDomain: boolean,
) {
  const [asked, setAsked] = useState<{
    username: string;
    domain: string;
  } | null>(null);
  return {
    setAsked,
    asks: always || !!asked,
    prefill: {
      username: asked?.username,
      domain: asked?.domain || hostDomain,
      withDomain,
    },
  };
}

/** What goes with the connect: the prompt's answer, or one typed elsewhere. */
export function loginToSend(
  prompted: PromptedLogin | null,
  password: string | undefined,
) {
  return prompted ?? (password ? { password } : undefined);
}
