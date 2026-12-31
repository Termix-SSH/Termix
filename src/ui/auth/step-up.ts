import { createListeners } from "@/lib/listeners";

// The one factor prompt the shell is showing, shared with StepUpPrompt.
let pending: { resolve: (ok: boolean) => void } | null = null;
let promise: Promise<boolean> | null = null;
let mounted = 0;
const listeners = createListeners();

export const subscribeStepUp = listeners.subscribe;

export function hasPendingStepUp(): boolean {
  return pending !== null;
}

export function settleStepUp(ok: boolean) {
  const current = pending;
  pending = null;
  promise = null;
  listeners.emit();
  current?.resolve(ok);
}

/** The prompt's host is mounted until the returned call. */
export function holdStepUp(): () => void {
  mounted++;
  return () => {
    mounted--;
    if (mounted === 0) settleStepUp(false);
  };
}

/** True once the person proved a factor, false when they gave up. */
export function requestStepUp(): Promise<boolean> {
  if (mounted === 0) return Promise.resolve(false);
  // One prompt at a time; a second ask waits on the same answer.
  if (promise) return promise;
  promise = new Promise<boolean>((resolve) => {
    pending = { resolve };
    listeners.emit();
  });
  return promise;
}

/** Whether a refused connect only waits for the person's second factor. */
export function asksForFactor(refusal: {
  requestTab?: unknown;
  requestKind?: unknown;
}): boolean {
  return (
    refusal.requestTab === "connect-verify" && refusal.requestKind === "verify"
  );
}
