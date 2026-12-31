/**
 * Brings back, in the background, the plugins the first start of this
 * version found were used. Login plugins first. Never holds up the start:
 * with no internet or a full disk it tries again later, waiting longer each
 * time.
 */

import fs from "node:fs";
import path from "node:path";
import { pluginLogger } from "../../logging/logger.js";
import { loadedPlugins } from "../../plugins/loaded.js";
import { getDownloadsDir } from "../../plugins/registry-index.js";
import { loadOfflinePackages, type OfflinePackage } from "./offline.js";
import { readRecord, updateRecord, type OldPluginEntry } from "./record.js";
import { restoreOrder, type OldManifest } from "./usage.js";
import { getErrorMessage } from "../../utils/error-message.js";

const BACKOFF_MINUTES = [1, 2, 4, 8, 16, 30];
const NETWORK_ERROR =
  /fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket|network|timed? ?out|aborted|status 5\d\d|HTTP 5\d\d/i;

export function dataDir(): string {
  return process.env.DATA_DIR || "./db/data";
}

const DISK_FULL = /ENOSPC|EDQUOT|no space left/i;

/** Whether trying again later may work: no internet, a registry hiccup or a full disk. */
export function isPassing(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  const message = getErrorMessage(error);
  if (code === "REGISTRY_UNREACHABLE" || DISK_FULL.test(message)) return true;
  if (typeof code === "string" && code !== "")
    return code === "ENOSPC" || code === "EDQUOT";
  return NETWORK_ERROR.test(message);
}

export function nextTry(attempts: number, now: number): string {
  const minutes =
    BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1] ?? 1;
  return new Date(now + minutes * 60_000).toISOString();
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let cleaned = false;
let firstPass = true;

/** Removes downloads a stopped start left half done. */
function clearStaleDownloads(ids: string[]): void {
  if (cleaned) return;
  cleaned = true;
  let names: string[];
  try {
    names = fs.readdirSync(getDownloadsDir());
  } catch {
    return;
  }
  for (const name of names) {
    if (
      !ids.some(
        (id) => name.startsWith(`${id}-`) || name.startsWith(`restore-${id}.`),
      )
    )
      continue;
    fs.rmSync(path.join(getDownloadsDir(), name), {
      recursive: true,
      force: true,
    });
  }
}

async function oldManifests(): Promise<Map<string, OldManifest>> {
  const { createCurrentPluginRepository } =
    await import("../../database/repositories/factory.js");
  const out = new Map<string, OldManifest>();
  for (const row of await createCurrentPluginRepository().listAll()) {
    try {
      out.set(row.id, JSON.parse(row.manifestJson ?? "{}") as OldManifest);
    } catch {
      out.set(row.id, {});
    }
  }
  return out;
}

async function lastError(pluginId: string): Promise<string | null> {
  const { createCurrentPluginRepository } =
    await import("../../database/repositories/factory.js");
  const row = await createCurrentPluginRepository().findById(pluginId);
  return row?.lastError ?? null;
}

// Installed but not running. A full disk can stop it too, and that passes.
async function notStarted(
  pluginId: string,
  version: string,
  entry: OldPluginEntry,
  now: number,
): Promise<Partial<OldPluginEntry>> {
  const error = (await lastError(pluginId)) ?? "did not start";
  if (!DISK_FULL.test(error)) {
    return { status: "failed", version, error, nextTryAt: undefined };
  }
  const attempts = (entry.attempts ?? 0) + 1;
  return {
    status: "waiting",
    version,
    attempts,
    error,
    nextTryAt: nextTry(attempts, now),
  };
}

/**
 * Brings back one plugin now. Updates its entry and returns it. A network
 * failure or a full disk keeps it waiting for the next try; anything else
 * marks it failed.
 */
export async function restoreOne(
  pluginId: string,
  offline: Map<string, OfflinePackage> | null,
  now = Date.now(),
): Promise<OldPluginEntry | null> {
  const record = await readRecord();
  const entry = record?.plugins[pluginId];
  if (!entry) return null;
  const { bringBackPlugin } = await import("../../plugins/manage.js");
  let change: Partial<OldPluginEntry>;
  try {
    const live = loadedPlugins().get(pluginId);
    const result =
      live?.state === "active"
        ? { version: live.manifest.version, state: "active" }
        : await bringBackPlugin(pluginId, {
            version: entry.version,
            file: offline?.get(pluginId),
          });
    change =
      result.state === "active"
        ? {
            status: "back",
            version: result.version,
            error: undefined,
            nextTryAt: undefined,
          }
        : await notStarted(pluginId, result.version, entry, now);
  } catch (error) {
    const attempts = (entry.attempts ?? 0) + 1;
    const message = getErrorMessage(error);
    change = isPassing(error)
      ? {
          status: "waiting",
          attempts,
          error: message,
          nextTryAt: nextTry(attempts, now),
        }
      : { status: "failed", attempts, error: message, nextTryAt: undefined };
  }
  const updated = await updateRecord((current) => {
    const target = current.plugins[pluginId];
    if (target) Object.assign(target, change, { used: true });
  });
  const result = updated?.plugins[pluginId] ?? null;
  if (result?.status === "back") {
    pluginLogger.info(`${pluginId} is back after the update`, {
      operation: "old_plugins_restore",
      pluginId,
    });
  } else if (result) {
    pluginLogger.warn(
      `${pluginId} could not come back yet: ${result.error ?? "unknown"}${
        result.status === "waiting" ? ", trying again later" : ""
      }`,
      { operation: "old_plugins_restore", pluginId },
    );
  }
  return result;
}

/**
 * One pass over every plugin still waiting whose time has come. After a
 * restart all of them get a try, since the admin may have fixed the network
 * or added the old plugins file.
 */
export async function restorePass(
  now = Date.now(),
  tryAll = false,
): Promise<void> {
  const record = await readRecord();
  if (!record || record.linked) return;
  const waiting = Object.values(record.plugins).filter(
    (entry) => entry.status === "waiting",
  );
  if (waiting.length === 0) return;
  clearStaleDownloads(waiting.map((entry) => entry.id));

  const offline = loadOfflinePackages(dataDir());
  const order = restoreOrder(
    waiting.map((entry) => entry.id),
    await oldManifests(),
  );
  // With no internet the rest would fail the same way, so they wait too,
  // except ones the old plugins file has.
  let networkDownUntil: string | undefined;
  const deferred: string[] = [];
  for (const id of order) {
    const entry = waiting.find((item) => item.id === id);
    if (!entry) continue;
    if (!tryAll && entry.nextTryAt && Date.parse(entry.nextTryAt) > now)
      continue;
    if (networkDownUntil && !offline?.has(id)) {
      deferred.push(id);
      continue;
    }
    const result = await restoreOne(id, offline, now);
    if (result?.status === "waiting") networkDownUntil = result.nextTryAt;
  }
  if (networkDownUntil && deferred.length > 0) {
    await updateRecord((current) => {
      for (const id of deferred) {
        const entry = current.plugins[id];
        if (entry?.status === "waiting") entry.nextTryAt = networkDownUntil;
      }
    });
  }
}

function schedule(delay: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(
    () => {
      timer = null;
      void runOldPluginRestore();
    },
    Math.max(0, delay),
  );
  timer.unref?.();
}

/** Runs a pass now, then plans the next one while anything still waits. */
export function runOldPluginRestore(): Promise<void> {
  if (running) return running;
  const tryAll = firstPass;
  firstPass = false;
  running = (async () => {
    try {
      await restorePass(Date.now(), tryAll);
    } catch (error) {
      pluginLogger.warn(
        `Bringing back plugins after the update stopped: ${getErrorMessage(
          error,
        )}`,
        { operation: "old_plugins_restore" },
      );
    }
    const record = await readRecord().catch(() => null);
    const entries: OldPluginEntry[] = Object.values(record?.plugins ?? {});
    const times = entries
      .filter((entry) => entry.status === "waiting")
      .map((entry) =>
        entry.nextTryAt ? Date.parse(entry.nextTryAt) : Date.now(),
      );
    if (times.length > 0) {
      schedule(Math.max(60_000, Math.min(...times) - Date.now()));
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Starts the background restore soon after the start finished. */
export function startOldPluginRestore(delay = 0): void {
  schedule(delay);
}

export function stopOldPluginRestore(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  cleaned = false;
  firstPass = true;
}
