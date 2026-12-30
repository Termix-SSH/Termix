import { useEffect, useRef } from "react";
import type { PublicLoginMethod } from "@/api/auth-methods-api";
import { isElectron } from "@/lib/electron";
import {
  removeSilentSigninFromSearch,
  shouldTriggerSilentSignin,
} from "./silent-signin";

/** A login method may start by itself (silent sign in), or ?silentSignin asks. */
export function useSilentSignin(
  loaded: boolean,
  external: PublicLoginMethod[],
  start: (methodId: string, instanceId?: string) => Promise<void>,
  onNothing: () => void,
): void {
  const tried = useRef(false);
  useEffect(() => {
    if (!loaded || tried.current) return;
    const buttons = external
      .filter((method) => method.kind === "redirect")
      .flatMap((method) =>
        method.instances.map((instance) => ({ method, instance })),
      );
    const autoStart = buttons.find(({ instance }) => instance.autoStart);
    const asked = shouldTriggerSilentSignin(window.location.search);
    if (!asked && !autoStart) return;
    tried.current = true;
    if (asked) {
      const search = removeSilentSigninFromSearch(window.location.search);
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${search}${window.location.hash}`,
      );
    }
    const target = autoStart ?? buttons[0];
    if (target && !isElectron()) {
      void start(target.method.id, target.instance.id);
    } else if (asked) {
      onNothing();
    }
  }, [loaded, external, start, onNothing]);
}
