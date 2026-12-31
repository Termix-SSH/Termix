/**
 * Old plugins after the update: what runs once the first start of this
 * version went well, and what the admin page and login screen read.
 */

import fs from "node:fs";
import path from "node:path";
import { systemLogger } from "../../logging/logger.js";
import { getPluginsDir, getUnpackedPluginsDir } from "../../plugins/paths.js";
import { getBuiltInFeature } from "../../features/list.js";
import { PROVENANCE_SUFFIX } from "../../plugins/registry-index.js";
import {
  COPY_KEEP_DAYS,
  LAST_VERSION_KEY,
  startCopyCleanup,
} from "../before-upgrade.js";
import { findOfflineFile } from "./offline.js";
import {
  readRecord,
  updateRecord,
  type OldPluginEntry,
  type OldPluginsRecord,
} from "./record.js";
import { dataDir, startOldPluginRestore } from "./restore.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** Removes the plugin copies of features built in now. Leaves their data. */
export function removeBuiltInCopies(ids: string[]): string[] {
  const removed: string[] = [];
  for (const id of ids) {
    if (!getBuiltInFeature(id)) continue;
    const file = path.join(getPluginsDir(), `${id}.tmxplug`);
    for (const target of [
      file,
      `${file}.sig`,
      `${file}${PROVENANCE_SUFFIX}`,
      path.join(getPluginsDir(), id),
      path.join(getUnpackedPluginsDir(), id),
    ]) {
      if (!fs.existsSync(target)) continue;
      fs.rmSync(target, { recursive: true, force: true });
      removed.push(path.basename(target));
    }
  }
  return removed;
}

/**
 * The unpacked copies go at once, 26.12 makes them again. The packages stay
 * as long as the database copy does: most 26.12 images don't carry every
 * plugin, so someone going back needs them.
 */
function tidyBuiltInCopies(record: OldPluginsRecord): boolean {
  for (const id of record.builtIn) {
    if (!getBuiltInFeature(id)) continue;
    fs.rmSync(path.join(getUnpackedPluginsDir(), id), {
      recursive: true,
      force: true,
    });
  }
  const age = Date.now() - Date.parse(record.decidedAt);
  if (age < COPY_KEEP_DAYS * 24 * 60 * 60 * 1000) return false;
  const removed = removeBuiltInCopies(record.builtIn);
  if (removed.length > 0) {
    systemLogger.info(
      `Removed plugin copies of features built into Termix now: ${removed.join(", ")}`,
      { operation: "old_plugins_tidy" },
    );
  }
  return true;
}

/**
 * A plugin brought back by an earlier build that is built in now: the
 * built-in runs, so its plugin copy goes and it moves to the built-in list.
 */
async function builtInSinceRestore(
  record: OldPluginsRecord,
): Promise<OldPluginsRecord | null> {
  const ids = Object.keys(record.plugins).filter((id) => getBuiltInFeature(id));
  if (ids.length === 0) return null;
  const removed = removeBuiltInCopies(ids);
  if (removed.length > 0) {
    systemLogger.info(
      `Removed restored plugin copies of features built into Termix now: ${removed.join(", ")}`,
      { operation: "old_plugins_tidy" },
    );
  }
  return updateRecord((current) => {
    for (const id of ids) {
      delete current.plugins[id];
      if (!current.builtIn.includes(id)) current.builtIn.push(id);
    }
    current.builtIn.sort();
  });
}

async function sendNotice(entries: OldPluginEntry[]): Promise<void> {
  const back = entries.filter((entry) => entry.used).length;
  const { sendCoreAlert } = await import("../../notify/core-notify.js");
  await sendCoreAlert({
    title: "Plugins after the update",
    body:
      back > 0
        ? `Termix is bringing back the ${back === 1 ? "plugin" : `${back} plugins`} you used. The Plugins page shows what came back and what stays off.`
        : "Plugins you did not use stay off. The Plugins page shows what moved into Termix and what you can turn on.",
    severity: "info",
    category: "termix.plugins_after_update",
    dedupeKey: "plugins-after-update",
    audience: "admins",
    link: { tab: "plugins" },
  });
}

/**
 * Called once the start went well: marks this version on the database,
 * tidies the files this version no longer reads, tells the admins once and
 * brings back the used plugins in the background.
 */
export async function afterGoodStart(): Promise<void> {
  try {
    const version = process.env.VERSION;
    if (version && version !== "unknown") {
      const { createCurrentSettingsRepository } =
        await import("../../database/repositories/factory.js");
      await createCurrentSettingsRepository().set(LAST_VERSION_KEY, version);
    }
    startCopyCleanup(dataDir());

    let record = await readRecord();
    if (!record) return;
    record = (await builtInSinceRestore(record)) ?? record;
    const tidied = record.builtInFilesRemoved || tidyBuiltInCopies(record);
    const entries = Object.values(record.plugins);
    const tellAdmins =
      !record.noticeSent &&
      !record.linked &&
      (entries.length > 0 || record.builtIn.length > 0);
    if (tellAdmins) await sendNotice(entries);
    if (tidied !== !!record.builtInFilesRemoved || !record.noticeSent) {
      await updateRecord((current) => {
        if (tidied) current.builtInFilesRemoved = true;
        current.noticeSent = true;
      });
    }
    if (!record.linked) startOldPluginRestore();
  } catch (error) {
    systemLogger.warn("Could not finish the work after the update", {
      operation: "old_plugins_after_start",
      error: getErrorMessage(error),
    });
  }
}

interface AfterUpdateView {
  fromVersion: string | null;
  decidedAt: string;
  builtIn: Array<{ id: string; name: string }>;
  plugins: OldPluginEntry[];
  offlineFile: string | null;
}

/** What the admin page shows. Null when this server never updated. */
export async function afterUpdateView(): Promise<AfterUpdateView | null> {
  const record = await readRecord();
  if (!record || record.linked) return null;
  const plugins = Object.values(record.plugins).sort(
    (a, b) => a.group - b.group || a.name.localeCompare(b.name),
  );
  if (plugins.length === 0 && record.builtIn.length === 0) return null;
  const file = findOfflineFile(dataDir());
  return {
    fromVersion: record.fromVersion,
    decidedAt: record.decidedAt,
    builtIn: record.builtIn.map((id) => ({
      id,
      name: getBuiltInFeature(id)?.manifest.name ?? id,
    })),
    plugins,
    offlineFile: file ? path.basename(file) : null,
  };
}

/** Login plugins still on their way back, or that could not come back. */
export async function loginPluginsAfterUpdate(): Promise<
  Array<{ name: string; failed: boolean }>
> {
  const record = await readRecord().catch(() => null);
  const entries: OldPluginEntry[] = Object.values(record?.plugins ?? {});
  return entries
    .filter(
      (entry) =>
        entry.used &&
        entry.group === 0 &&
        (entry.status === "waiting" || entry.status === "failed"),
    )
    .map((entry) => ({ name: entry.name, failed: entry.status === "failed" }));
}
