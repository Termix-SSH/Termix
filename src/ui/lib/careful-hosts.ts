// The saved hosts marked "Be careful", by id. Kept here so the marks and the
// questions agree on them everywhere in the app.
import { useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";

export type HostId = number | string | null | undefined;

interface MarkableHost {
  id: number | string;
  name?: string | null;
  ip?: string | null;
  careful?: boolean | null;
}

let names = new Map<string, string>();
const listeners = createListeners();

export function setCarefulHosts(hosts: MarkableHost[]): void {
  names = new Map(
    hosts
      .filter((host) => host.careful)
      .map((host) => [
        String(host.id),
        host.name || host.ip || String(host.id),
      ]),
  );
  listeners.emit();
}

/** Names of the marked hosts among these, each once. */
export function carefulNames(ids: readonly HostId[]): string[] {
  return [...new Set(ids.map(String))].flatMap((id) => names.get(id) ?? []);
}

export function useIsCareful(hostId: HostId): boolean {
  return useSyncExternalStore(listeners.subscribe, () =>
    names.has(String(hostId)),
  );
}
