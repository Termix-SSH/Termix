/** The parts of a plugin context Wake-on-LAN uses, in memory. */

import { vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";

export const USER = "user-1";
export const HOST = 5;
export const RELAY = 9;
export const MAC = "01:23:45:67:89:ab";

type Level = "none" | "connect" | "edit";

export function fakeContext() {
  const settings = new Map<number, Record<string, unknown>>([
    [HOST, { macAddress: MAC }],
  ]);
  const access = new Map<number, Level>();
  const kv = new Map<string, unknown>();
  const state = {
    user: USER as string | null,
    maySend: true,
    device: null as Record<string, unknown> | null,
    relay: { code: 0, stdout: "", stderr: "" },
  };
  const rows = () => (state.device ? [state.device] : []);
  const exec = vi.fn(
    async (_host: number, _command: string, _options: { stdin: string }) =>
      state.relay,
  );
  const record = vi.fn(async (_entry: Record<string, unknown>) => {});
  const ctx = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    currentActor: () => state.user,
    audit: { record },
    rbac: {
      has: async () => state.maySend,
      require: () => (_req: unknown, _res: unknown, next: () => void) => next(),
    },
    kv: {
      get: async (key: string) => kv.get(key) ?? null,
      set: async (key: string, value: unknown) => void kv.set(key, value),
    },
    secrets: { unseal: async (value: string) => value.replace("sealed:", "") },
    db: {
      define: async () => ({ hostId: {} }),
      client: async () => ({
        select: () => ({
          from: () =>
            Object.assign(Promise.resolve(rows()), {
              where: async () => rows(),
            }),
        }),
      }),
    },
    settings: {
      getAll: async (_scope: string, id: number) => settings.get(id) ?? {},
      setHost: vi.fn(async (id: number, key: string, value: unknown) => {
        settings.set(id, { ...settings.get(id), [key]: value });
      }),
      listHostValues: async (key: string) =>
        [...settings].flatMap(([hostId, all]) =>
          key in all ? [{ hostId, userId: USER, value: all[key] }] : [],
        ),
    },
    hosts: {
      get: async (id: number) => ({ id, name: "NAS", ip: "10.0.0.5" }),
      checkAccess: async (id: number, level: Level) => {
        const has = access.get(id) ?? "edit";
        return { hasAccess: has === "edit" || has === level };
      },
    },
    ssh: { exec },
  };
  return {
    ctx: ctx as unknown as PluginContext,
    settings,
    access,
    kv,
    state,
    exec,
    record,
  };
}
