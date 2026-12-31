import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../backend/plugins/sdk/testing";
import "@/features";
import {
  hasFeatureFrontend,
  importFeatureFrontend,
} from "@/registry/feature-frontends";
import { listHostProtocols } from "@/registry/host-protocols";
import { listHostActions } from "@/registry/host-contributions";
import {
  createQuickConnectHost,
  quickConnectTargets,
} from "@/sidebar/quick-connect-host";
import { quickConnectGuacHost } from "@/features/remote-desktop/quick-connect-guac-host";
import { availableProtocols } from "@/features/file-manager/host-settings";
import { hostToSSHHost } from "@/lib/host-to-ssh-host";

const FEATURES = readdirSync(join(__dirname, "../../features")).filter((id) =>
  hasFeatureFrontend(id),
);

const apps: RenderedPluginApp[] = [];

beforeAll(async () => {
  for (const id of FEATURES) {
    const plugin = (await importFeatureFrontend(id)) as never;
    const { manifest } = await import(
      `../../../backend/features/${id}/manifest.ts`
    );
    apps.push(await renderWithApp(plugin, { manifest }));
  }
}, 60_000);

afterAll(async () => {
  for (const app of apps) await app.deactivate();
});

const login = {
  ip: "100.78.68.100",
  username: "tester",
  authType: "password",
  password: "pw",
};

function quickHost(id: string, fields?: Record<string, string>) {
  const protocol = listHostProtocols().find((entry) => entry.id === id);
  if (!protocol) throw new Error(`no protocol ${id}`);
  return createQuickConnectHost({
    ...login,
    port: protocol.defaultPort,
    protocol,
    fields,
  });
}

const tabTypes = (host: ReturnType<typeof quickHost>) =>
  quickConnectTargets(listHostActions(), host).map((action) => action.tabType);

describe("Quick Connect protocols", () => {
  it("offers every protocol that works without a saved host", () => {
    const ids = listHostProtocols().map((entry) => entry.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "rdp",
        "vnc",
        "ard",
        "rustdesk",
        "telnet",
        "ftp",
        "webdav",
        "smb",
      ]),
    );
    const missing = listHostProtocols()
      .filter((entry) => !entry.quickConnect)
      .map((entry) => entry.id);
    // Moonlight needs a PC picked and paired on a saved host first.
    expect(missing).toEqual(["moonlight"]);
  });

  it("opens a terminal and files for SSH", () => {
    const host = createQuickConnectHost({ ...login, port: 22 });
    expect(
      quickConnectTargets(listHostActions(), host).map((a) => a.tabType),
    ).toEqual(expect.arrayContaining(["terminal", "files"]));
  });

  it.each([
    ["rdp", "rdp"],
    ["vnc", "vnc"],
    ["ard", "ard"],
    ["rustdesk", "rustdesk"],
    ["telnet", "telnet"],
    ["ftp", "files"],
    ["webdav", "files"],
    ["smb", "files"],
  ])("opens %s in its %s tab and nothing that needs SSH", (id, tab) => {
    const types = tabTypes(quickHost(id));
    expect(types[0]).toBe(tab);
    expect(types).not.toContain("terminal");
  });

  it("offers the SMB share and keeps typed fields in the login", () => {
    const smb = listHostProtocols().find((entry) => entry.id === "smb");
    expect(smb?.quickConnect?.showDomain).toBe(true);
    expect(smb?.quickConnect?.fields).toEqual([
      expect.objectContaining({ key: "share" }),
    ]);
    // Left empty, the files tab lists the shares.
    expect(smb?.quickConnect?.fields?.[0].required).toBeFalsy();
    const host = quickHost("smb", { share: "termixrw" });
    expect(host.quickConnectLogin?.fields).toEqual({ share: "termixrw" });
  });

  it("hands the files tab the typed login and only its protocol", () => {
    for (const id of ["ftp", "webdav", "smb"]) {
      const sshHost = hostToSSHHost(quickHost(id, { share: "s" }));
      expect(sshHost).toMatchObject({
        quickConnectLogin: { protocol: id, username: "tester", password: "pw" },
      });
      expect(availableProtocols(sshHost)).toEqual([id]);
    }
  });

  it("names field labels in the owning feature", () => {
    const webdav = listHostProtocols().find((entry) => entry.id === "webdav");
    expect(webdav?.quickConnect?.fields?.[0]).toMatchObject({
      key: "https",
      labelKey: "file-manager:webdav.https",
      defaultValue: "true",
    });
  });

  it("asks RustDesk for an ID and password, its own server is optional", () => {
    const { quickConnect } = listHostProtocols().find(
      (entry) => entry.id === "rustdesk",
    )!;
    expect(quickConnect).toMatchObject({
      noPort: true,
      noUsername: true,
      addressLabelKey: "remote-desktop:hosts.rustdesk.quickAddress",
      addressHintKey: "remote-desktop:hosts.rustdesk.quickAddressHint",
    });
    expect(quickConnect!.fields!.length).toBeGreaterThan(0);
    expect(quickConnect!.fields!.every((field) => field.advanced)).toBe(true);
    const host = quickHost("rustdesk", { rustdeskIdServer: "10.0.0.9" });
    expect(quickConnectGuacHost(host as never, "rustdesk")).toMatchObject({
      connectionType: "rustdesk",
      rustdeskFields: { rustdeskIdServer: "10.0.0.9" },
    });
  });

  it("dials Telnet with the typed port and login", () => {
    const host = createQuickConnectHost({
      ...login,
      port: 2323,
      protocol: listHostProtocols().find((entry) => entry.id === "telnet"),
    });
    expect(quickConnectGuacHost(host as never, "telnet")).toMatchObject({
      connectionType: "telnet",
      port: 2323,
      username: "tester",
      password: "pw",
    });
  });
});
