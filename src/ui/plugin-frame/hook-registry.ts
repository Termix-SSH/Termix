import { createListeners } from "@/lib/listeners";
import type { HookSpec } from "@/plugin-frame/frame-hooks";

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
