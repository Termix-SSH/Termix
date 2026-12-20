import { afterEach, describe, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/file-manager/index";
import { manifest as manifestJson } from "../../../../backend/features/file-manager/manifest.js";
import strings from "@/locales/en.json";
const locales = strings.features["file-manager"];

const manifest = manifestJson as unknown as PluginManifest;

const declared = (views?: Array<{ id: string }>) =>
  (views ?? []).map((view) => view.id).sort();

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("activates and registers only views its manifest declares", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    const contributes = manifest.contributes as unknown as Record<
      string,
      Array<{ id: string }> | undefined
    >;
    const tabs = declared(contributes.tabs);
    const panels = [...declared(contributes.panels), ...tabs];
    for (const id of rendered.registered.tabs()) expect(tabs).toContain(id);
    for (const id of rendered.registered.panels()) expect(panels).toContain(id);
  });

  it("registers the files and sftp tabs", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.tabs().sort()).toEqual([
      "file-editor",
      "files",
      "sftp",
    ]);
  });

  it("registers the sftp rail item pointing at the sftp tab", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    const railItems = rendered.registered.railItems();
    expect(railItems.map((item) => item.id)).toContain("sftp");
  });

  it("registers a files host action opening the files tab", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    const hostActions = rendered.registered.hostActions();
    expect(hostActions).toContainEqual(
      expect.objectContaining({ id: "files", tabType: "files" }),
    );
  });

  it("only adds host editor sections for FTP, WebDAV and SMB", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.hostEditorSections()).toEqual([
      "ftp",
      "webdav",
      "smb",
    ]);
  });

  it("registers its open actions and the tab menu entry", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.actions().sort()).toEqual([
      "file-manager.openFromTab",
      "files.openEditor",
      "files.openHost",
    ]);
    expect(rendered.registered.slot("tab.menu").sort()).toEqual([
      "file-manager.openFromTab",
    ]);
  });

  it("removes everything it registered on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.tabs()).toEqual([]);
    expect(app.registered.panels()).toEqual([]);
    expect(app.registered.railItems()).toEqual([]);
    expect(app.registered.hostActions()).toEqual([]);
    expect(app.registered.hostEditorSections()).toEqual([]);
    expect(app.registered.dashboardCards()).toEqual([]);
    expect(app.registered.settingsComponents()).toEqual([]);
    expect(app.registered.actions()).toEqual([]);
  });
});
