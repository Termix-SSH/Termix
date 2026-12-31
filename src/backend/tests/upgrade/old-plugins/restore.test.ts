/**
 * Bringing back used old plugins in the background: login plugins first,
 * no internet means waiting longer each time, the old plugins file stands
 * in for the registry, and a download a stopped start left behind is
 * cleared.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OldPluginEntry,
  OldPluginsRecord,
} from "../../../upgrade/old-plugins/record.js";

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  manifests: new Map<string, Record<string, unknown>>(),
  lastErrors: new Map<string, string>(),
  live: new Map<string, { state: string; manifest: { version: string } }>(),
  bringBack: null as unknown as ReturnType<typeof vi.fn>,
  downloads: "",
}));

vi.mock("../../../logging/logger.js", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { pluginLogger: log, systemLogger: log, databaseLogger: log };
});
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => h.settings.get(key) ?? null,
    set: async (key: string, value: string) => void h.settings.set(key, value),
  }),
  createCurrentPluginRepository: () => ({
    listAll: async () =>
      [...h.manifests].map(([id, manifest]) => ({
        id,
        manifestJson: JSON.stringify(manifest),
      })),
    findById: async (id: string) => ({
      id,
      lastError: h.lastErrors.get(id) ?? null,
    }),
  }),
}));
vi.mock("../../../plugins/manage.js", () => ({
  bringBackPlugin: (...args: unknown[]) => h.bringBack(...args),
}));
vi.mock("../../../plugins/loaded.js", () => ({
  loadedPlugins: () => ({ get: (id: string) => h.live.get(id) }),
}));
vi.mock("../../../plugins/registry-index.js", () => ({
  getDownloadsDir: () => h.downloads,
}));

const restore = await import("../../../upgrade/old-plugins/restore.js");
const { OLD_PLUGINS_KEY, readRecord } =
  await import("../../../upgrade/old-plugins/record.js");

let dataDir: string;

function entry(
  id: string,
  extra: Partial<OldPluginEntry> = {},
): OldPluginEntry {
  return {
    id,
    name: id,
    status: "waiting",
    used: true,
    reasons: [{ kind: "table", detail: `p_${id}` }],
    group: 2,
    version: "1.0.0",
    ...extra,
  };
}

function seed(
  entries: OldPluginEntry[],
  extra: Partial<OldPluginsRecord> = {},
) {
  const record: OldPluginsRecord = {
    version: 1,
    decidedAt: "2026-12-12T00:00:00.000Z",
    fromVersion: "26.12",
    builtIn: [],
    plugins: Object.fromEntries(entries.map((e) => [e.id, e])),
    ...extra,
  };
  h.settings.set(OLD_PLUGINS_KEY, JSON.stringify(record));
}

async function plugins() {
  return (await readRecord())!.plugins;
}

async function writeOfflineFile(ids: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "offline-src-"));
  for (const id of ids) {
    fs.writeFileSync(path.join(dir, `${id}.tmxplug`), `package ${id}`);
    fs.writeFileSync(path.join(dir, `${id}.tmxplug.sig`), `sig ${id}`);
  }
  await tar.create(
    { file: path.join(dataDir, "termix-old-plugins.tar"), cwd: dir },
    ids.flatMap((id) => [`${id}.tmxplug`, `${id}.tmxplug.sig`]),
  );
  fs.rmSync(dir, { recursive: true, force: true });
}

const offline = (code?: string) =>
  Object.assign(new Error("fetch failed"), code ? { code } : {});

beforeEach(() => {
  h.settings.clear();
  h.manifests.clear();
  h.lastErrors.clear();
  h.live.clear();
  h.bringBack = vi.fn(async (id: string) => ({
    version: "1.2.0",
    state: "active",
    id,
  }));
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-data-"));
  h.downloads = path.join(dataDir, "plugins", ".downloads");
  process.env.DATA_DIR = dataDir;
  restore.stopOldPluginRestore();
});

afterEach(() => {
  restore.stopOldPluginRestore();
  delete process.env.DATA_DIR;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("isPassing and nextTry", () => {
  it("waits on network trouble and gives up on real errors", () => {
    expect(restore.isPassing(new Error("fetch failed"))).toBe(true);
    expect(restore.isPassing(new Error("connect ECONNREFUSED 1.2.3.4"))).toBe(
      true,
    );
    expect(restore.isPassing(new Error("registry answered HTTP 503"))).toBe(
      true,
    );
    expect(
      restore.isPassing(
        Object.assign(new Error("x"), { code: "REGISTRY_UNREACHABLE" }),
      ),
    ).toBe(true);
    expect(
      restore.isPassing(
        Object.assign(new Error("timed out"), { code: "INCOMPATIBLE" }),
      ),
    ).toBe(false);
    expect(restore.isPassing(new Error("signature does not match"))).toBe(
      false,
    );
  });

  it("waits on a full disk, since freeing space fixes it", () => {
    expect(
      restore.isPassing(
        Object.assign(new Error("ENOSPC: no space left on device, write"), {
          code: "ENOSPC",
        }),
      ),
    ).toBe(true);
    expect(
      restore.isPassing(
        Object.assign(new Error("install failed: ENOSPC: no space left"), {
          code: "INSTALL_FAILED",
        }),
      ),
    ).toBe(true);
    expect(
      restore.isPassing(Object.assign(new Error("quota"), { code: "EDQUOT" })),
    ).toBe(true);
  });

  it("waits 1, 2, 4, 8, 16 then 30 minutes", () => {
    const minutes = [1, 2, 3, 4, 5, 6, 9].map(
      (attempt) => (Date.parse(restore.nextTry(attempt, 0)) - 0) / 60_000,
    );
    expect(minutes).toEqual([1, 2, 4, 8, 16, 30, 30]);
  });

  it("reads DATA_DIR", () => {
    expect(restore.dataDir()).toBe(dataDir);
  });
});

describe("restoreOne", () => {
  it("marks a plugin back with the version that came", async () => {
    seed([entry("notes")]);
    const result = await restore.restoreOne("notes", null);
    expect(h.bringBack).toHaveBeenCalledWith("notes", {
      version: "1.0.0",
      file: undefined,
    });
    expect(result).toMatchObject({ status: "back", version: "1.2.0" });
  });

  it("takes a plugin already running as back without touching it", async () => {
    seed([entry("notes")]);
    h.live.set("notes", { state: "active", manifest: { version: "1.1.0" } });
    expect(await restore.restoreOne("notes", null)).toMatchObject({
      status: "back",
      version: "1.1.0",
    });
    expect(h.bringBack).not.toHaveBeenCalled();
  });

  it("marks one that installed but did not start as failed, with why", async () => {
    seed([entry("notes")]);
    h.bringBack = vi.fn(async () => ({ version: "1.2.0", state: "failed" }));
    h.lastErrors.set("notes", "needs a newer Termix");
    expect(await restore.restoreOne("notes", null)).toMatchObject({
      status: "failed",
      error: "needs a newer Termix",
    });
  });

  it("keeps one that could not start on a full disk waiting", async () => {
    seed([entry("notes")]);
    h.bringBack = vi.fn(async () => ({ version: "1.2.0", state: "failed" }));
    h.lastErrors.set("notes", "ENOSPC: no space left on device, write");
    expect(await restore.restoreOne("notes", null, 0)).toMatchObject({
      status: "waiting",
      attempts: 1,
      nextTryAt: new Date(60_000).toISOString(),
    });
  });

  it("keeps it waiting when the disk fills during the download", async () => {
    seed([entry("notes")]);
    h.bringBack = vi.fn(async () => {
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), {
        code: "ENOSPC",
      });
    });
    expect(await restore.restoreOne("notes", null, 0)).toMatchObject({
      status: "waiting",
      attempts: 1,
    });
  });

  it("keeps it waiting with a later try when there is no internet", async () => {
    seed([entry("notes")]);
    h.bringBack = vi.fn(async () => {
      throw offline();
    });
    const result = await restore.restoreOne("notes", null, 0);
    expect(result).toMatchObject({
      status: "waiting",
      attempts: 1,
      nextTryAt: new Date(60_000).toISOString(),
    });
  });

  it("fails for good on an error a retry will not fix", async () => {
    seed([entry("notes")]);
    h.bringBack = vi.fn(async () => {
      throw Object.assign(new Error("Only an official signature"), {
        code: "NOT_OFFICIAL",
      });
    });
    expect(await restore.restoreOne("notes", null)).toMatchObject({
      status: "failed",
      error: "Only an official signature",
      nextTryAt: undefined,
    });
  });

  it("does nothing for a plugin the record does not have", async () => {
    seed([]);
    expect(await restore.restoreOne("notes", null)).toBeNull();
  });
});

describe("restorePass", () => {
  it("brings back login plugins first, then access ones, then the rest", async () => {
    h.manifests.set("ldap", {
      contributes: { auth: { loginMethods: ["ldap"] } },
    });
    h.manifests.set("vault", {
      contributes: { auth: { secretSchemes: ["vault"] } },
    });
    h.manifests.set("notes", {});
    seed([entry("notes"), entry("vault"), entry("ldap")]);
    await restore.restorePass();
    expect(h.bringBack.mock.calls.map((call) => call[0])).toEqual([
      "ldap",
      "vault",
      "notes",
    ]);
    expect(Object.values(await plugins()).map((p) => p.status)).toEqual([
      "back",
      "back",
      "back",
    ]);
  });

  it("skips plugins whose next try has not come, and ones not waiting", async () => {
    seed([
      entry("notes", { nextTryAt: new Date(10_000).toISOString() }),
      entry("cron", { status: "off", used: false }),
      entry("git", { status: "failed" }),
    ]);
    await restore.restorePass(5_000);
    expect(h.bringBack).not.toHaveBeenCalled();
    await restore.restorePass(20_000);
    expect(h.bringBack.mock.calls.map((call) => call[0])).toEqual(["notes"]);
  });

  it("stops after the first network failure and moves the rest to the same try", async () => {
    seed([entry("a"), entry("b"), entry("c")]);
    h.bringBack = vi.fn(async () => {
      throw offline();
    });
    await restore.restorePass(0);
    expect(h.bringBack).toHaveBeenCalledTimes(1);
    const after = await plugins();
    expect(after.a).toMatchObject({ status: "waiting", attempts: 1 });
    expect(after.b.nextTryAt).toBe(after.a.nextTryAt);
    expect(after.c.nextTryAt).toBe(after.a.nextTryAt);
    expect(after.b.attempts).toBeUndefined();
  });

  it("still brings back plugins the old plugins file has while offline", async () => {
    await writeOfflineFile(["c"]);
    seed([entry("a"), entry("b"), entry("c")]);
    h.bringBack = vi.fn(async (id: string, options: { file?: unknown }) => {
      if (!options.file) throw offline();
      return { version: "1.0.0", state: "active" };
    });
    await restore.restorePass(0);
    expect(h.bringBack.mock.calls.map((call) => call[0])).toEqual(["a", "c"]);
    expect(h.bringBack.mock.calls[1][1].file).toEqual({
      buffer: Buffer.from("package c"),
      signature: "sig c",
    });
    const after = await plugins();
    expect(after.c.status).toBe("back");
    expect(after.b.status).toBe("waiting");
  });

  it("clears downloads a stopped start left half done, once", async () => {
    fs.mkdirSync(h.downloads, { recursive: true });
    for (const name of [
      "notes-1.0.0-abcd.tmxplug",
      "notes-1.0.0-abcd.tmxplug.sig",
      "restore-notes.tmxplug",
      "cron-1.0.0-ffff.tmxplug",
    ])
      fs.writeFileSync(path.join(h.downloads, name), "half");
    seed([entry("notes")]);
    await restore.restorePass();
    expect(fs.readdirSync(h.downloads)).toEqual(["cron-1.0.0-ffff.tmxplug"]);
    expect((await plugins()).notes.status).toBe("back");
  });

  it("does nothing on a linked desktop", async () => {
    seed([entry("notes")], { linked: true });
    await restore.restorePass();
    expect(h.bringBack).not.toHaveBeenCalled();
  });

  it("does nothing without a record", async () => {
    await restore.restorePass();
    expect(h.bringBack).not.toHaveBeenCalled();
  });
});

describe("runOldPluginRestore", () => {
  it("plans the next pass while something still waits", async () => {
    vi.useFakeTimers();
    try {
      seed([entry("notes")]);
      h.bringBack = vi.fn(async () => {
        throw offline();
      });
      await restore.runOldPluginRestore();
      expect(h.bringBack).toHaveBeenCalledTimes(1);
      h.bringBack = vi.fn(async () => ({ version: "1.0.0", state: "active" }));
      await vi.advanceTimersByTimeAsync(61_000);
      expect(h.bringBack).toHaveBeenCalledTimes(1);
      expect((await plugins()).notes.status).toBe("back");
    } finally {
      vi.useRealTimers();
    }
  });

  it("tries every waiting plugin right after a restart", async () => {
    await writeOfflineFile(["notes"]);
    const nextTryAt = new Date(Date.now() + 25 * 60_000).toISOString();
    seed([entry("notes", { attempts: 5, nextTryAt })]);
    await restore.runOldPluginRestore();
    expect((await plugins()).notes.status).toBe("back");

    seed([entry("cron", { attempts: 5, nextTryAt })]);
    await restore.runOldPluginRestore();
    expect((await plugins()).cron.status).toBe("waiting");
  });

  it("runs one pass at a time", async () => {
    seed([entry("notes")]);
    const first = restore.runOldPluginRestore();
    expect(restore.runOldPluginRestore()).toBe(first);
    await first;
    expect(h.bringBack).toHaveBeenCalledTimes(1);
  });

  it("starts after the given delay", async () => {
    vi.useFakeTimers();
    try {
      seed([entry("notes")]);
      restore.startOldPluginRestore(5_000);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(h.bringBack).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(h.bringBack).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
