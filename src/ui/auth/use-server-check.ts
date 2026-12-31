import { retryDelay } from "@/lib/wait";
import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { getSetupRequired } from "@/api/auth-api";

export type ServerState =
  "checking" | "ready" | "starting" | "unreachable" | "refused";

/** Failed tries that still count as "the server is starting". */
const STARTING_TRIES = 5;

/**
 * Asks the server whether it is up and whether it still needs its first
 * account. Right after an update the first answers can fail, so it keeps
 * asking and moves on by itself once the server is back.
 */
export function useServerCheck(enabled: boolean) {
  const [state, setState] = useState<ServerState>("checking");
  const [setupRequired, setSetupRequired] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = (tries: number) => {
      getSetupRequired()
        .then((res) => {
          if (cancelled) return;
          setSetupRequired(!!res.setup_required);
          setState("ready");
        })
        .catch((error) => {
          if (cancelled) return;
          // Not on the server's address list, so asking again won't help.
          if (error instanceof ApiError && error.code === "ADDRESS_NOT_ALLOWED")
            return setState("refused");
          setState(tries + 1 < STARTING_TRIES ? "starting" : "unreachable");
          timer = setTimeout(
            () => attempt(tries + 1),
            retryDelay(tries, 500, 5000),
          );
        });
    };
    attempt(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled]);

  return { state, setupRequired };
}
