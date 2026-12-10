import { afterEach, describe, expect, it, vi } from "vitest";
import type { LoadedPlugin } from "../../plugins/loader.js";

const records = [
  { id: "notes", state: "enabled", manifestJson: "{}" },
  { id: "off", state: "disabled", manifestJson: "{}" },
];

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginRepository: () => ({
    listAll: async () => records,
    findById: async (id: string) => records.find((record) => record.id === id),
    update: async () => {},
    create: async () => {},
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async () => [],
    revoke: async () => {},
    grant: async () => {},
  }),
}));
vi.mock("../../plugins/manage.js", () => ({
  applyStoredPluginChoices: async () => {},
  restoreMissingPlugins: async () => [],
  installNewShippedPlugins: async () => [],
  updateStuckSyncProvider: async () => {},
}));
vi.mock("../../plugins/revocations.js", () => ({
  loadStoredRevocations: async () => {},
}));
vi.mock("../../plugins/community-looks.js", () => ({
  loadCommunityLooks: async () => {},
}));
vi.mock("../../plugins/signers.js", () => ({
  noteSignerChanges: async () => {},
}));
vi.mock("../../plugins/bundled-index.js", () => ({
  initialPluginState: () => "enabled",
}));

const { getPluginRuntime, initializePlugins, resetPluginRuntime } =
  await import("../../plugins/index.js");

function plugin(id: string): LoadedPlugin {
  return {
    id,
    source: "user",
    state: "loaded",
    manifest: { id, name: id, version: "1.0.0", capabilities: [] },
  } as unknown as LoadedPlugin;
}

afterEach(() => resetPluginRuntime());

describe("initializePlugins", () => {
  it("reports the plugins listed once they are found, before they finish activating", async () => {
    const listed = vi.fn();
    const { loader } = getPluginRuntime();
    let finishFinding!: () => void;
    vi.spyOn(loader, "loadAll").mockReturnValue(
      new Promise((resolve) => {
        finishFinding = () => resolve([plugin("notes"), plugin("off")]);
      }),
    );
    let finishActivating!: () => void;
    const activateAll = vi.spyOn(loader, "activateAll").mockReturnValue(
      new Promise((resolve) => {
        finishActivating = () =>
          resolve({
            activated: ["notes"],
            blocked: new Map(),
            failed: new Map(),
          });
      }),
    );

    const init = initializePlugins({ onListed: listed });
    await vi.waitFor(() => expect(loader.loadAll).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(listed).not.toHaveBeenCalled();

    finishFinding();
    // Listed while the enabled plugin is still activating.
    await vi.waitFor(() => expect(activateAll).toHaveBeenCalledWith(["notes"]));
    await vi.waitFor(() => expect(listed).toHaveBeenCalledOnce());

    finishActivating();
    await init;
    expect(listed).toHaveBeenCalledOnce();
  });
});
