import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { getLoginRules, reportActivity } from "@/api/login-security-api";

const STORAGE_KEY = "termix.loginSecurity.lastActive";
const TICK_MS = 1_000;
const BEAT_MS = 60_000;
const WARN_MS = 60_000;

/** Output in an open terminal is not activity, only what a person does. */
const ACTIVITY_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
] as const;

// Shared across tabs, so a busy tab keeps the quiet ones signed in too.
function readLastActive(own: number): number {
  try {
    const stored = Number(localStorage.getItem(STORAGE_KEY));
    // A clock set back leaves a time ahead of now, which would never run out.
    return stored > own && stored <= Date.now() ? stored : own;
  } catch {
    return own;
  }
}

function writeLastActive(at: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(at));
  } catch {
    // Private windows can refuse storage; this tab still tracks itself.
  }
}

/**
 * Signs out after the idle time the admin set, with a notice shortly before.
 * The server ends the session on its own too, so this only has to tell it
 * about activity that makes no requests.
 */
export function IdleSignOut({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useTranslation();
  const [minutes, setMinutes] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const warning = useRef(false);
  const stay = useRef<() => void>(() => {});
  const signOut = useRef(onSignOut);
  signOut.current = onSignOut;

  useEffect(() => {
    let live = true;
    getLoginRules()
      .then((rules) => {
        if (live) setMinutes(Number(rules?.idleTimeoutMinutes) || 0);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (minutes <= 0) return;
    const limit = minutes * 60_000;
    const warnAt = limit - Math.min(WARN_MS, limit / 2);
    const beatEvery = Math.min(BEAT_MS, limit / 4);
    let last = Date.now();
    let written = last;
    let beat = last;
    let done = false;
    writeLastActive(last);

    const send = () => {
      beat = Date.now();
      void reportActivity().catch(() => {});
    };
    const warn = (left: number | null) => {
      warning.current = left !== null;
      setSecondsLeft(left);
    };
    const mark = () => {
      // Moving the mouse past the notice is no answer to it.
      if (warning.current) return;
      last = Date.now();
      if (last - written < TICK_MS) return;
      written = last;
      writeLastActive(last);
    };
    const check = () => {
      if (done) return;
      const idle = Date.now() - readLastActive(last);
      if (idle >= limit) {
        done = true;
        warn(null);
        signOut.current();
        return;
      }
      warn(idle >= warnAt ? Math.ceil((limit - idle) / 1000) : null);
      if (idle < beatEvery && Date.now() - beat >= beatEvery) send();
    };
    stay.current = () => {
      warn(null);
      last = written = Date.now();
      writeLastActive(last);
      send();
    };

    for (const name of ACTIVITY_EVENTS)
      window.addEventListener(name, mark, { capture: true, passive: true });
    // Hidden tabs and sleeping laptops skip ticks, so look again on return.
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, TICK_MS);
    return () => {
      for (const name of ACTIVITY_EVENTS)
        window.removeEventListener(name, mark, { capture: true });
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
      warning.current = false;
    };
  }, [minutes]);

  const keep = useCallback(() => stay.current(), []);

  return (
    <Dialog
      open={secondsLeft !== null}
      onOpenChange={(open) => {
        if (!open) keep();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("auth.idle.title")}</DialogTitle>
          <DialogDescription>
            {t("auth.idle.body", { seconds: secondsLeft ?? 0 })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => signOut.current()}>
            {t("auth.idle.signOut")}
          </Button>
          <Button variant="primary" autoFocus onClick={keep}>
            {t("auth.idle.stay")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
