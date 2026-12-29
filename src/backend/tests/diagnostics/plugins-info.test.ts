import { describe, expect, it, vi } from "vitest";

const records = [
  {
    id: "host-layout",
    version: "1.0.0",
    source: "official",
    state: "failed",
    lastError: "Not in this image and could not be downloaded",
    manifestJson: JSON.stringify({
      id: "host-layout",
      capabilities: ["ui:layout"],
      contributes: { layouts: [{ id: "x" }] },
    }),
  },
  {
    id: "my-tool",
    version: "2.0.0",
    source: "user",
    state: "failed",
    lastError: "broke",
    manifestJson: JSON.stringify({ id: "my-tool", capabilities: [] }),
  },
];

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginRepository: () => ({ listAll: async () => records }),
}));
vi.mock("../../plugins/runtime.js", () => ({
  getPluginRuntime: () => ({
    loader: {
      list: () => [],
      skipped: () => [
        {
          id: "old-theme",
          version: "1.0.0",
          layouts: [],
          themes: ["t"],
          error: "is a layout or theme plugin",
        },
        {
          id: "broken",
          version: null,
          layouts: [],
          themes: [],
          error: "bad manifest",
        },
      ],
    },
  }),
}));
vi.mock("../../plugins/sandbox/supervisor.js", () => ({
  getSandboxSupervisor: () => ({ status: () => [] }),
}));
vi.mock("../../plugins/install-checks.js", () => ({
  isRetiredLookRecord: (_id: string, manifest: { capabilities?: string[] }) =>
    Boolean(manifest.capabilities?.includes("ui:layout")),
}));

const { describePlugins } = await import("../../diagnostics/plugins-info.js");

describe("describePlugins", () => {
  it("leaves out old layout and theme plugins that never run", async () => {
    const { plugins, skipped } = await describePlugins();
    expect(plugins.map((p) => p.id)).toEqual(["my-tool"]);
    expect(skipped.map((s) => s.id)).toEqual(["broken"]);
  });
});
