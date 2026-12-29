import { retryDelay } from "@/lib/wait";
import { useEffect, useRef, useState } from "react";
import { requestDesktopAutoSession } from "@/api/auth-api";
import {
  getEmbeddedServerFailure,
  type EmbeddedServerFailure,
} from "@/lib/embedded-server-status";
import {
  clearDesktopManualLogout,
  hasDesktopManualLogout,
  storeAuth,
} from "@/lib/stored-login";
import type { SignedIn } from "./finish-login";

/**
 * waiting: the local server is still starting, keep asking.
 * signed-out: the person signed out of the local app on purpose.
 * declined: the local server said no, show the retry panel.
 * failed: the local server died; failure says why.
 */
export type DesktopPhase = "waiting" | "signed-out" | "declined" | "failed";

/**
 * The desktop app signs in to its own local server by itself. That server
 * can take a long time on a cold start, so a connection error is retried
 * for as long as it may still be booting. A login form is never shown.
 */
export function useDesktopSession(
  enabled: boolean,
  onSignedIn: (user: SignedIn) => void,
) {
  const [phase, setPhase] = useState<DesktopPhase>(() =>
    hasDesktopManualLogout() ? "signed-out" : "waiting",
  );
  const [failure, setFailure] = useState<EmbeddedServerFailure | null>(null);
  const [tries, setTries] = useState(0);
  const signedIn = useRef(onSignedIn);
  signedIn.current = onSignedIn;

  useEffect(() => {
    if (!enabled || phase !== "waiting") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const retryUnlessGone = async () => {
      const gone = await getEmbeddedServerFailure();
      if (cancelled) return;
      if (gone) {
        setFailure(gone);
        setPhase("failed");
        return;
      }
      timer = setTimeout(
        () => setTries((count) => count + 1),
        retryDelay(tries, 1000, 10000),
      );
    };
    requestDesktopAutoSession()
      .then((outcome) => {
        if (cancelled) return;
        if (outcome.kind === "success") {
          storeAuth(outcome.data.username || "");
          clearDesktopManualLogout();
          signedIn.current({
            username: outcome.data.username || "",
            userId: outcome.data.userId || undefined,
            isAdmin: !!outcome.data.is_admin,
          });
          return;
        }
        if (outcome.kind === "retry") void retryUnlessGone();
        else setPhase("declined");
      })
      .catch(() => {
        if (!cancelled) void retryUnlessGone();
      });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, phase, tries]);

  const continueLocal = () => {
    clearDesktopManualLogout();
    setTries(0);
    setPhase("waiting");
  };

  return { phase, failure, continueLocal };
}
