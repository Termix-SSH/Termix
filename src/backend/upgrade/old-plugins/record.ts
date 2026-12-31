/**
 * What the first start of this version decided about the plugins an older
 * Termix shipped, and how bringing the used ones back is going. One settings
 * row, written once by the decision and then by the restore.
 */

import type { UsageReason } from "./usage.js";

export const OLD_PLUGINS_KEY = "old_plugins_after_update";

type OldPluginStatus = "waiting" | "back" | "off" | "failed" | "retired";

export interface OldPluginEntry {
  id: string;
  name: string;
  status: OldPluginStatus;
  used: boolean;
  reasons: UsageReason[];
  /** 0 login, 1 other sign in, secret or access plugin, 2 the rest. */
  group: number;
  version?: string;
  error?: string;
  attempts?: number;
  nextTryAt?: string;
}

export interface OldPluginsRecord {
  version: 1;
  decidedAt: string;
  fromVersion: string | null;
  /** Ids of features built into Termix now that were plugins before. */
  builtIn: string[];
  plugins: Record<string, OldPluginEntry>;
  /** Unused plugins still to be switched off, gone once that is done. */
  switchOff?: string[];
  noticeSent?: boolean;
  builtInFilesRemoved?: boolean;
  /** A linked desktop leaves its plugins to the server. */
  linked?: boolean;
}

async function settings() {
  const { createCurrentSettingsRepository } =
    await import("../../database/repositories/factory.js");
  return createCurrentSettingsRepository();
}

export async function readRecord(): Promise<OldPluginsRecord | null> {
  const raw = await (await settings()).get(OLD_PLUGINS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as OldPluginsRecord;
    return parsed && typeof parsed.plugins === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeRecord(record: OldPluginsRecord): Promise<void> {
  await (await settings()).set(OLD_PLUGINS_KEY, JSON.stringify(record));
}

let queue: Promise<unknown> = Promise.resolve();

/** Changes the record one writer at a time. */
export function updateRecord(
  change: (record: OldPluginsRecord) => void,
): Promise<OldPluginsRecord | null> {
  const run = queue.then(async () => {
    const record = await readRecord();
    if (!record) return null;
    change(record);
    await writeRecord(record);
    return record;
  });
  queue = run.catch(() => {});
  return run;
}
