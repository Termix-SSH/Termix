import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import en from "@/locales/en.json";
import { UpdatesSection } from "@/plugins/UpdatesSection";
import type { PluginEntry } from "@/plugins/plugin-model";
import type { PluginsManager } from "@/plugins/use-plugins-manager";

function plugin(id: string, extra: Partial<PluginEntry> = {}): PluginEntry {
  return {
    id,
    name: id,
    version: "1.0.0",
    latestVersion: "1.1.0",
    addedCapabilities: [],
    versions: [],
    autoUpdate: false,
    pinnedVersion: null,
    ...extra,
  } as unknown as PluginEntry;
}

function manager(): PluginsManager {
  return {
    busy: new Set<string>(),
    managedByServer: false,
    lastCheckedAt: null,
    updateAll: vi.fn(),
    requestUpdate: vi.fn(),
    setOptions: vi.fn(),
  } as unknown as PluginsManager;
}

async function show(plugins: PluginEntry[], m = manager(), onOpen = vi.fn()) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
  });
  render(
    <I18nextProvider i18n={i18n}>
      <UpdatesSection plugins={plugins} manager={m} onOpen={onOpen} />
    </I18nextProvider>,
  );
  return { m, onOpen };
}

afterEach(cleanup);

describe("UpdatesSection", () => {
  it("shows each update as a row in one card", async () => {
    const { m, onOpen } = await show([
      plugin("plain"),
      plugin("gated", { addedCapabilities: ["net"] as never }),
      plugin("pinned", { pinnedVersion: "1.0.0" }),
    ]);
    expect(document.querySelectorAll("[data-slot=section-card]")).toHaveLength(
      1,
    );
    expect(document.querySelectorAll("[data-slot=list-row]")).toHaveLength(3);
    expect(screen.getByText(/Pinned to 1.0.0/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Update all" }));
    expect(m.updateAll).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(m.requestUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "plain" }),
    );
    fireEvent.click(screen.getByText("gated"));
    expect(onOpen).toHaveBeenCalledWith("gated");
  });

  it("says everything is up to date when nothing waits", async () => {
    await show([]);
    expect(screen.getByText("Everything is up to date.")).toBeTruthy();
  });
});
