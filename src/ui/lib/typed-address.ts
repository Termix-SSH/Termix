import { useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";

/** An address someone typed in Find anything, to open Quick connect with. */
export interface TypedAddress {
  ip: string;
  port?: number;
  username?: string;
}

let typed: TypedAddress | null = null;
const listeners = createListeners<[]>();

export function setTypedAddress(next: TypedAddress | null): void {
  typed = next;
  listeners.emit();
}

export function useTypedAddress(): TypedAddress | null {
  return useSyncExternalStore(listeners.subscribe, () => typed);
}
