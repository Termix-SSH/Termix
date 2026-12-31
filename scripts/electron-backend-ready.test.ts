import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

import {
  getGlobalLogLevel,
  setGlobalLogLevel,
  systemLogger,
} from "../src/backend/logging/logger";

const starter = readFileSync(
  new URL("../src/backend/starter.ts", import.meta.url),
  "utf8",
);
// The steps start-up is split into, which the slice below calls.
const steps = starter.slice(
  starter.indexOf("async function loadLogLevel("),
  starter.indexOf("\n(async () => {"),
);
// Start-up from the HTTP server to the end, with its imports stubbed.
const boot = (
  stripTypeScriptTypes(steps) +
  starter.slice(
    starter.indexOf(
      'const { serverReady } = await import("./database/database.js");',
    ),
    starter.indexOf(
      "} catch (error)",
      starter.indexOf("const { listenForDevReloads }"),
    ),
  )
).replaceAll(/\bimport\(/g, "load(");

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const READY = { type: "backend-ready" };
const LISTED = { type: "plugins-listed" };

/**
 * Runs start-up from the HTTP server on, holding the server, plugin
 * discovery and plugin activation each until a test lets it go.
 */
function runBoot(env: Record<string, string>) {
  const http = gate();
  const discovery = gate();
  const activation = gate();
  const send = vi.fn(() => !!env.ELECTRON_EMBEDDED || !!env.TERMIX_DEV_RELOAD);
  const initializePlugins = vi.fn(
    async (options: { onListed?: () => void }) => {
      await discovery.opened;
      // Where initializePlugins has listed the plugins it is about to start.
      options.onListed?.();
      await activation.opened;
      return [];
    },
  );
  const noop = () => {};
  const modules: Record<string, unknown> = {
    "./database/database.js": { serverReady: http.opened },
    "./rbac/known-permissions.js": { primeKnownPermissions: async () => {} },
    "./database/repositories/factory.js": {
      getCurrentSettingValue: () => null,
    },
    "./notify/admin-alerts.js": { startAdminAlerts: noop },
    "./notify/disk-watch.js": { startDiskWatch: noop },
    "./plugins/sandbox/memory.js": { startMemoryWatch: noop },
    "./audit/audit-chain.js": { startAuditChainChecks: noop },
    "./auth/admin-holds.js": { startAdminHolds: noop },
    "./recovery/requests.js": { startRecoveryWatch: noop },
    "./operations/maintenance.js": {
      startOperationsMaintenance: async () => {},
    },
    "./credentials/secret-reminders.js": { startSecretReminders: noop },
    "./credentials/change/runs.js": { startCredentialChanges: noop },
    "./plugins/index.js": { initializePlugins },
    "./features/runtime.js": { startBuiltInFeature: async () => {} },
    "./upgrade/boot-migrations.js": { runPluginDataMigrations: async () => {} },
    "./hosts/connection-upkeep.js": { startConnectionUpkeep: noop },
    "./hosts/sources/schedule.js": { startHostSourceSchedule: noop },
    "./rbac/expired-access.js": { startExpiredAccessCleanup: noop },
    "./trash/schedule.js": { startTrashExpiry: noop },
    "./server-backup/schedule.js": { startServerBackupSchedule: noop },
    "./plugins/auto-update.js": { startPluginAutoUpdate: noop },
    "./plugins/revocations.js": { startTrustChecks: noop },
    "./updates/desktop-update-check.js": { startDesktopUpdateCheck: noop },
    "./upgrade/old-plugins/index.js": { afterGoodStart: async () => {} },
    "./server/retired-env.js": { logRetiredEnv: noop },
    "./upgrade/guacd-retirement.js": { tellAdminsGuacdIsGone: noop },
    "./plugins/dev-reload.js": { listenForDevReloads: noop },
    "./upgrade/stopped-notice.js": { tellAdminsWhatStopped: noop },
  };
  const imported: string[] = [];
  const failures: unknown[] = [];
  const finished = vi.fn();
  const done = (
    runInNewContext(`(async () => { ${boot} })()`, {
      load: async (name: string) => {
        imported.push(name);
        return modules[name];
      },
      process: { env },
      embedded: env.ELECTRON_EMBEDDED === "true",
      // As in starter.ts: one part that fails does not stop the rest.
      startPart: async (_name: string, start: () => Promise<void>) => {
        try {
          await start();
        } catch (error) {
          failures.push(error);
        }
      },
      sendToParent: send,
      systemLogger,
      setGlobalLogLevel,
      getErrorMessage: String,
      initStartTime: Date.now(),
      freshInstall: false,
      dataDir: "data",
      noteRestore: async () => {},
      Date,
    }) as Promise<void>
  ).then(finished);
  const sent = () => send.mock.calls.map((call) => (call as unknown[])[0]);
  return {
    http,
    discovery,
    activation,
    send,
    sent,
    initializePlugins,
    modules,
    imported,
    failures,
    finished,
    done,
  };
}

describe("backend readiness announcement", () => {
  it.each(["warn", "error"])(
    "tells the desktop app once HTTP is up, then once plugins are listed, with %s logging",
    async (level) => {
      const original = getGlobalLogLevel();
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        setGlobalLogLevel(level);
        const run = runBoot({ ELECTRON_EMBEDDED: "true" });
        await settle();
        expect(run.sent()).toEqual([]);

        run.http.open();
        await settle();
        expect(run.initializePlugins).toHaveBeenCalledOnce();
        // The window opens while plugins are still being found.
        expect(run.sent()).toEqual([READY]);
        expect(log).not.toHaveBeenCalled();

        run.discovery.open();
        await settle();
        expect(run.sent()).toEqual([READY, LISTED]);
        expect(run.finished).not.toHaveBeenCalled();

        run.activation.open();
        await run.done;
        expect(run.sent()).toEqual([READY, LISTED]);
        // A missing stub would be swallowed by start-up's own catch.
        expect(run.imported.filter((name) => !(name in run.modules))).toEqual(
          [],
        );
        expect(run.failures).toEqual([]);
      } finally {
        setGlobalLogLevel(original);
        log.mockRestore();
      }
    },
  );

  it("keeps dev.mjs waiting until plugins have started", async () => {
    const run = runBoot({
      ELECTRON_EMBEDDED: "true",
      TERMIX_DEV_RELOAD: "true",
    });
    run.http.open();
    run.discovery.open();
    await settle();
    expect(run.sent()).not.toContainEqual(READY);

    run.activation.open();
    await run.done;
    // dev.mjs ignores plugins-listed.
    expect(run.sent()).toEqual([LISTED, READY]);
  });

  it("tells the desktop app the plugins are listed when the plugin runtime fails", async () => {
    const run = runBoot({ ELECTRON_EMBEDDED: "true" });
    run.initializePlugins.mockRejectedValueOnce(new Error("broken"));
    run.http.open();
    await run.done;
    expect(run.sent()).toEqual([READY, LISTED]);
  });

  it("sends nothing from the standalone backend", async () => {
    const run = runBoot({});
    run.http.open();
    run.discovery.open();
    run.activation.open();
    await run.done;
    expect(run.send).not.toHaveBeenCalled();
  });
});
