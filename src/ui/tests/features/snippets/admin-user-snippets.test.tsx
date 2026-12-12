import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "@termix-ssh/plugin-sdk/testing";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import type { PluginApiClient } from "@termix-ssh/plugin-sdk/frontend";
import * as plugin from "@/features/snippets/index";
import { manifest as manifestJson } from "../../../../backend/features/snippets/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["snippets"];

const manifest = manifestJson as unknown as PluginManifest;
const TARGET = { headers: { "X-Admin-Target-User": "u2" } };

function fakeApi(rows: unknown[]) {
  const api = {
    get: vi.fn(async () => ({ data: rows })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  };
  return api as typeof api & PluginApiClient;
}

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe("snippet pickers while an admin edits another user's host", () => {
  it("list the user's own snippets", async () => {
    const api = fakeApi([{ id: 1, name: "a", content: "ls", isNote: true }]);
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    rendered.renderHostEditorSection("snippets", { form: {} });
    await screen.findAllByRole("option", { name: "a", hidden: true });
    expect(api.get).toHaveBeenCalledWith("/");
  });

  it("list the target user's snippets", async () => {
    const api = fakeApi([]);
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    rendered.renderHostEditorSection("snippets", {
      form: {},
      adminTargetUserId: "u2",
    });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/", TARGET));
  });
});

describe("admin user snippets tab", () => {
  it("fills the admin.userTabs slot", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.slot("admin.userTabs")).toEqual([
      "snippets.adminUserTab",
    ]);
  });

  it("creates a snippet for the target user", async () => {
    const api = fakeApi([]);
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    rendered.renderSlot("admin.userTabs", {
      user: { id: "u2", username: "bob" },
    });

    fireEvent.click(await screen.findByText("Add Snippet"));
    fireEvent.change(screen.getByPlaceholderText("Snippet name"), {
      target: { value: "restart" },
    });
    fireEvent.change(screen.getByPlaceholderText("Command content"), {
      target: { value: "systemctl restart nginx" },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/",
        { name: "restart", content: "systemctl restart nginx", folder: null },
        TARGET,
      ),
    );
  });
});
