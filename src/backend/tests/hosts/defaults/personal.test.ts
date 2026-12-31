import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";

const db = vi.hoisted(() => ({
  hosts: [] as Array<Record<string, unknown>>,
  defaults: [] as Array<Record<string, unknown>>,
  stored: {} as Record<string, unknown>,
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostDefaultsRepository: () => ({
    listHosts: async ({ hostIds }: { hostIds: number[] }) =>
      db.hosts.filter((host) => hostIds.includes(host.id as number)),
    listForUsers: async () => db.defaults,
    listFolders: async () => [],
  }),
}));
vi.mock("../../../plugins/settings.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAllSettings: async () => ({ ...db.stored }),
}));
vi.mock("../../../hosts/host-settings-plugins.js", () => ({
  hostSettingsPlugins: () => [manifest],
}));

const manifest = {
  id: "term",
  contributes: {
    settings: {
      host: {
        fields: [
          { key: "font", type: "text", default: "Mono", personal: true },
          { key: "size", type: "number", default: 14, personal: true },
          { key: "startup", type: "text", default: "" },
        ],
      },
    },
  },
} as unknown as PluginManifest;

const { hostValuesFor, personalHostValue } =
  await import("../../../hosts/defaults/personal.js");

const userDefault = (userId: string, key: string, value: unknown) => ({
  level: "user",
  scopeKey: `u:${userId}`,
  userId,
  folderId: null,
  namespace: "term",
  key,
  value: JSON.stringify(value),
});

beforeEach(() => {
  db.hosts = [
    { id: 1, userId: "owner", defaultOverrides: '{"term":["size"]}' },
  ];
  db.defaults = [
    userDefault("viewer", "font", "Fira"),
    userDefault("viewer", "size", 20),
  ];
  db.stored = { font: "Owner Font", size: 11, startup: "top" };
});

describe("hostValuesFor", () => {
  it("gives a viewer their own look only where the host follows its defaults", async () => {
    expect(await hostValuesFor(manifest, "viewer", 1)).toEqual({
      font: "Fira",
      size: 11,
      startup: "top",
    });
    expect(await personalHostValue(manifest, 1, "viewer", "font")).toEqual({
      applies: true,
      value: "Fira",
    });
  });

  it("gives the owner the stored values", async () => {
    expect(await hostValuesFor(manifest, "owner", 1)).toEqual(db.stored);
  });

  it("gives the user's defaults over the built in ones without a host", async () => {
    expect(await hostValuesFor(manifest, "viewer")).toEqual({
      font: "Fira",
      size: 20,
      startup: "",
    });
  });
});
