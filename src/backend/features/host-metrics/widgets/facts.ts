import type { SampleFact } from "../../../hosts/scripts/index.js";
import type { WidgetType } from "../../../../types/host-metrics/stats-widgets.js";
import type {
  CardNote,
  UpdateStatus,
} from "../../../../types/host-metrics/metrics.js";

/**
 * What the viewers of a host show: card ids, plus "updates" for the updates
 * and restart line. Null is everything, for viewers that don't say.
 */
export type MetricsNeeds = ReadonlySet<string> | null;

/** Which facts each card shows. CPU cores are cheap and always wanted. */
const CARD_FACTS: Partial<Record<WidgetType | "updates", SampleFact>> = {
  cpu: "cpu_hardware",
  disk: "disk_hardware",
  network: "network_hardware",
  gpu: "gpu_hardware",
  login_stats: "login_stats",
  ports: "ports",
  firewall: "firewall",
  updates: "updates",
};

const FACT_MS = 5 * 60_000;
const UPDATES_MS = 6 * 60 * 60_000;
/** Opening a page reads facts again that are older than this. */
const REOPEN_MS = 60_000;

/** The parsed facts that go into a sample as they are. */
interface FactValues {
  login_stats?: unknown;
  ports?: unknown;
  firewall?: unknown;
  updates?: UpdateStatus;
  /** Graphics adapters of a Mac or FreeBSD host, from its driver list. */
  adapters?: unknown;
  /** Whether this Windows login may ask WMI. */
  wmi?: boolean;
  /** Why a fact could not be read. */
  notes?: { login_stats?: CardNote; firewall?: CardNote };
}

export interface HostFacts {
  /** Set once the host is known not to take the Linux script. */
  platform?: "darwin" | "freebsd" | "windows" | "routeros";
  /** The host has answered the script before. */
  answered?: boolean;
  at: Partial<Record<SampleFact, number>>;
  /** Hardware sections as printed, read together with each sample. */
  sections: Record<string, string>;
  values: FactValues;
}

export function wantsCard(needs: MetricsNeeds, id: string): boolean {
  return needs === null || needs.has(id);
}

/** Slow facts per host, kept between polls. */
export class FactStore {
  private readonly hosts = new Map<number, HostFacts>();

  get(hostId: number): HostFacts {
    let facts = this.hosts.get(hostId);
    if (!facts) {
      facts = { at: {}, sections: {}, values: {} };
      this.hosts.set(hostId, facts);
    }
    return facts;
  }

  /** The facts a poll has to read now. */
  due(hostId: number, needs: MetricsNeeds, now = Date.now()): Set<SampleFact> {
    const { at } = this.get(hostId);
    const due = new Set<SampleFact>();
    const check = (fact: SampleFact) => {
      const age = now - (at[fact] ?? -Infinity);
      if (age >= (fact === "updates" ? UPDATES_MS : FACT_MS) || age < 0)
        due.add(fact);
    };
    check("cores");
    for (const [card, fact] of Object.entries(CARD_FACTS)) {
      if (wantsCard(needs, card)) check(fact);
    }
    return due;
  }

  /** The first sample left the update check out, so another has to follow. */
  updatesWaiting(hostId: number, needs: MetricsNeeds): boolean {
    const { answered, at } = this.get(hostId);
    return (
      !!answered && at.updates === undefined && wantsCard(needs, "updates")
    );
  }

  /** Someone opened a page: what it shows is read again unless it is new. */
  reopened(hostId: number, needs: MetricsNeeds, now = Date.now()): void {
    const at = this.hosts.get(hostId)?.at;
    if (!at) return;
    for (const [card, fact] of Object.entries(CARD_FACTS)) {
      if (fact === "updates" || !wantsCard(needs, card)) continue;
      if (now - (at[fact] ?? 0) > REOPEN_MS) delete at[fact];
    }
  }

  /** The host restarted, so what waited for a restart may be done. */
  restarted(hostId: number): void {
    const at = this.hosts.get(hostId)?.at;
    if (at) delete at.updates;
  }

  delete(hostId: number): void {
    this.hosts.delete(hostId);
  }

  clear(): void {
    this.hosts.clear();
  }
}

/** True when a sample taken for `had` has all that `needs` asks for. */
export function coversNeeds(had: MetricsNeeds, needs: MetricsNeeds): boolean {
  if (had === null) return true;
  if (needs === null) return false;
  return [...needs].every((id) => had.has(id));
}
