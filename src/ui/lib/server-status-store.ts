import { createListeners, type Listeners } from "@/lib/listeners";

export type StatusValue = "online" | "offline" | "unknown";

export interface ServerStatusEntry {
  reason?: "host_key_changed";
  status: "online" | "offline";
  lastChecked: string;
}

type Listener = () => void;

/**
 * Mutable store for per-host status so list rows can subscribe to a single host
 * via useSyncExternalStore instead of re-rendering the whole tree on every poll.
 */
export class ServerStatusStore {
  private statuses = new Map<number, ServerStatusEntry>();
  private initialLoadComplete = false;
  private checksOff = false;
  private readonly hostListeners = new Map<number, Listeners>();
  private readonly allListeners = createListeners();
  private readonly metaListeners = createListeners();

  /** "unknown" until the host has been checked. */
  getStatus(hostId: number): StatusValue {
    return this.statuses.get(hostId)?.status ?? "unknown";
  }

  /** Whether the last check met another host key than the saved one. */
  hasChangedKey(hostId: number): boolean {
    return this.statuses.get(hostId)?.reason === "host_key_changed";
  }

  getStatuses(): Map<number, ServerStatusEntry> {
    return this.statuses;
  }

  getInitialLoadComplete(): boolean {
    return this.initialLoadComplete;
  }

  /** Nothing checks hosts (no host status plugin), so none will leave "unknown". */
  getChecksOff(): boolean {
    return this.checksOff;
  }

  getMetaSnapshot(): string {
    return `${this.initialLoadComplete ? 1 : 0}${this.checksOff ? 1 : 0}`;
  }

  subscribeHost(hostId: number, listener: Listener): () => void {
    let set = this.hostListeners.get(hostId);
    if (!set) {
      set = createListeners();
      this.hostListeners.set(hostId, set);
    }
    const leave = set.subscribe(listener);
    return () => {
      leave();
      if (set.size() === 0) {
        this.hostListeners.delete(hostId);
      }
    };
  }

  subscribeAll = (listener: Listener) => this.allListeners.subscribe(listener);
  subscribeMeta = (listener: Listener) =>
    this.metaListeners.subscribe(listener);

  setInitialLoadComplete(complete: boolean): void {
    if (this.initialLoadComplete === complete) return;
    this.initialLoadComplete = complete;
    this.emitMeta();
    this.emitAll();
  }

  setChecksOff(off: boolean): void {
    if (this.checksOff === off) return;
    this.checksOff = off;
    for (const id of this.hostListeners.keys()) this.emitHost(id);
    this.emitMeta();
    this.emitAll();
  }

  /**
   * Replace status map. Notifies only hosts whose status value changed,
   * plus allListeners when any change occurred.
   */
  applyStatuses(next: Map<number, ServerStatusEntry>): void {
    const changedIds: number[] = [];

    for (const [id, entry] of next) {
      if (
        this.statuses.get(id)?.status !== entry.status ||
        this.statuses.get(id)?.reason !== entry.reason
      )
        changedIds.push(id);
    }
    for (const id of this.statuses.keys()) {
      if (!next.has(id)) changedIds.push(id);
    }

    this.statuses = next;
    if (changedIds.length === 0) return;
    for (const id of changedIds) {
      this.emitHost(id);
    }
    this.emitAll();
  }

  /** Forgets everything, on sign out. */
  clear(): void {
    this.applyStatuses(new Map());
    this.setChecksOff(false);
    this.setInitialLoadComplete(false);
  }

  private emitHost(hostId: number): void {
    this.hostListeners.get(hostId)?.emit();
  }

  private emitAll(): void {
    this.allListeners.emit();
  }

  private emitMeta(): void {
    this.metaListeners.emit();
  }
}
