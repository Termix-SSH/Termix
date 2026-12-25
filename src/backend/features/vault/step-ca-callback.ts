import type { CallbackQuery, CallbackResult } from "./step-ca-runtime.js";

/**
 * The step-ca feature serves the old /plugin-api/step-ca/callback, and the
 * vault feature runs the sign-ins. This links the two, whichever starts first.
 */

type Complete = (query: CallbackQuery) => Promise<CallbackResult>;

let complete: Complete | null = null;
let served = false;

/** Called by the vault feature. Returns the undo. */
export function setStepCaCompleter(next: Complete): () => void {
  complete = next;
  return () => {
    if (complete === next) complete = null;
  };
}

/** Called by the step-ca feature while it serves the callback. */
export function setStepCaCallbackServed(on: boolean): void {
  served = on;
}

export function isStepCaCallbackServed(): boolean {
  return served;
}

export async function completeStepCaSignIn(
  query: CallbackQuery,
): Promise<CallbackResult> {
  if (!complete) {
    return { ok: false, message: "This sign-in request is no longer active." };
  }
  return complete(query);
}
