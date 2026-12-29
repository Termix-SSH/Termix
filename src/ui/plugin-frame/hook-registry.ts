import { createListeners } from "@/lib/listeners";

export interface HookSpec {
  key: string;
  use: (...args: never[]) => unknown;
  /** Called once per host with that host, as useDot is. */
  perHost?: boolean;
  /**
   * Called once per row the shell shows right now (state.dataRows[key]),
   * with the owner's context and the row key, as data slot hooks are.
   */
  perRow?: boolean;
}

const specs = new Map<string, HookSpec>();
const listeners = createListeners();
let snapshot: HookSpec[] = [];

export const subscribeHooks = listeners.subscribe;

export function getHooks(): HookSpec[] {
  return snapshot;
}

function emit() {
  snapshot = [...specs.values()];
  listeners.emit();
}

export function addHook(spec: HookSpec): void {
  specs.set(spec.key, spec);
  emit();
}

export function removeHook(key: string): void {
  if (specs.delete(key)) emit();
}
