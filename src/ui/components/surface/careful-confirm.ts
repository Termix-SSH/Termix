import { createContext, useCallback, useContext } from "react";
import i18n from "i18next";
import { carefulNames, type HostId } from "@/lib/careful-hosts";
import { useConfirm } from "./surface-hooks";

/** The host a screen acts on, for parts that only know their session. */
export const CarefulHostContext = createContext<HostId>(null);

interface Question {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  warning?: string;
}

/** The line that names the marked hosts among these, if there are any. */
export function carefulWarning(hostIds: readonly HostId[]): string | undefined {
  const names = carefulNames(hostIds);
  if (names.length === 0) return undefined;
  const hosts = names.join(", ");
  return i18n.t("careful.warning", { count: names.length, hosts }) || hosts;
}

/** The question, with that line when a host among these is marked. */
export function withCareful<T extends { title: string }>(
  hostIds: readonly HostId[],
  question: T,
): T & { warning?: string } {
  const warning = carefulWarning(hostIds);
  return warning ? { ...question, warning } : question;
}

/**
 * Asks before something risky when a host among these is marked "Be careful",
 * and goes straight on when none is. It helps against mistakes and is not a
 * permission. With `always` the question shows for every host.
 */
export function askCareful(
  ask: (question: Question) => Promise<boolean>,
  hostIds: readonly HostId[],
  question: Question,
  always = false,
): Promise<boolean> {
  const full = withCareful(hostIds, question);
  if (!always && !full.warning) return Promise.resolve(true);
  return ask(full);
}

/** useConfirm for risky actions, on the given host or the screen's own. */
export function useCarefulConfirm(hostId?: HostId) {
  const confirm = useConfirm();
  const own = useContext(CarefulHostContext);
  const id = hostId ?? own;
  return {
    /** Always asks, and says when the host is marked. */
    confirm: useCallback<typeof confirm>(
      (question) => confirm(withCareful([id], question)),
      [confirm, id],
    ),
    /** Asks only when the host is marked. */
    askFirst: useCallback(
      (question: Question) => askCareful(confirm, [id], question),
      [confirm, id],
    ),
  };
}
