/** Folder pairs a person saved. They name folders of this computer, so they stay on it. */
import { readLocalJson } from "@/lib/local-storage";
import type { SyncSetup } from "./scan";

export interface SavedPair extends SyncSetup {
  id: string;
  hostId: number;
}

const KEY = "termix:sftp:sync-pairs";

function isPair(value: unknown): value is SavedPair {
  const pair = value as Partial<SavedPair> | null;
  return (
    typeof pair === "object" &&
    pair !== null &&
    typeof pair.id === "string" &&
    typeof pair.hostId === "number" &&
    typeof pair.localPath === "string" &&
    typeof pair.remotePath === "string" &&
    typeof pair.ignore === "string" &&
    typeof pair.deleteExtra === "boolean" &&
    (pair.direction === "toHost" || pair.direction === "toComputer") &&
    (pair.compare === "time" || pair.compare === "checksum")
  );
}

function readAll(): SavedPair[] {
  const saved = readLocalJson(KEY);
  return Array.isArray(saved) ? saved.filter(isPair) : [];
}

export function savedPairs(hostId: number): SavedPair[] {
  return readAll().filter((pair) => pair.hostId === hostId);
}

/** Saves a pair. The same two folders in the same direction are one pair. */
export function savePair(hostId: number, setup: SyncSetup): void {
  const same = (pair: SavedPair) =>
    pair.hostId === hostId &&
    pair.localPath === setup.localPath &&
    pair.remotePath === setup.remotePath &&
    pair.direction === setup.direction;
  const all = readAll();
  const id =
    all.find(same)?.id ??
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem(
    KEY,
    JSON.stringify([
      ...all.filter((pair) => !same(pair)),
      { ...setup, id, hostId },
    ]),
  );
}

export function forgetPair(id: string): void {
  localStorage.setItem(
    KEY,
    JSON.stringify(readAll().filter((pair) => pair.id !== id)),
  );
}
