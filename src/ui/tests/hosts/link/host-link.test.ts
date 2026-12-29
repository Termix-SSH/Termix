import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appHostLink,
  parseHostLink,
  webHostLink,
  type HostLink,
} from "@/types/host-link";
import { hostLinkOf } from "@/hosts/link/host-link-of";
import { openHostLink } from "@/hosts/link/link-draft";
import { captureAddHostLink, onAddHostLink } from "@/lib/add-host-link";
import {
  applyHostDraft,
  createHostEditorForm,
  draftProtocolFlags,
} from "@/hosts/editor/host-form-data";
import { draftOwnKeys } from "@/hosts/editor/form-mapping";
import { registerHostProtocol } from "@/registry/host-protocols";
import { takePendingManageRequest } from "@/manage/manage-requests";
import type { Host } from "@/types/ui-types";

registerHostProtocol({
  id: "rdp",
  pluginId: "remote-desktop",
  settingKey: "enableRdp",
  portKey: "rdpPort",
  defaultPort: 3389,
  titleKey: "rdp",
  icon: (() => null) as never,
});

const link: HostLink = {
  name: "Web & db #1",
  address: "10.0.0.5",
  port: 2222,
  protocol: "ssh",
  username: "deploy",
  tags: ["prod", "eu west"],
};

afterEach(() => {
  takePendingManageRequest();
  sessionStorage.clear();
  window.location.hash = "";
});

describe("host link format", () => {
  it("reads back what it wrote, as an app link and a web link", () => {
    const app = appHostLink(link);
    const web = webHostLink("https://termix.example.com/base/", link);
    expect(app.startsWith("termix://add-host#v=1&")).toBe(true);
    expect(
      web.startsWith("https://termix.example.com/base/#add-host&v=1&"),
    ).toBe(true);
    expect(parseHostLink(app)).toEqual(link);
    expect(parseHostLink(web)).toEqual(link);
    expect(parseHostLink(web.slice(web.indexOf("#")))).toEqual(link);
  });

  it("keeps everything after the # so no server sees it", () => {
    const url = new URL(webHostLink("https://termix.example.com", link));
    expect(url.pathname).toBe("/");
    expect(url.search).toBe("");
  });

  it("carries no secret of the host", () => {
    const host = {
      id: "3",
      name: "box",
      ip: "box.lan",
      port: 22,
      username: "root",
      enableSsh: true,
      tags: [],
      password: "hunter2-secret",
      key: "PRIVATE-KEY-DATA",
      keyPassword: "pass-phrase",
      sudoPassword: "sudo-secret",
      credentialId: 987654,
      notes: "note text",
    } as unknown as Host;
    const out = appHostLink(hostLinkOf(host));
    for (const secret of [
      "hunter2",
      "PRIVATE",
      "pass-phrase",
      "sudo-secret",
      "987654",
      "note",
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(parseHostLink(out)).toEqual({
      name: "box",
      address: "box.lan",
      port: 22,
      protocol: "ssh",
      username: "root",
      tags: [],
    });
  });

  it("uses the other protocol of a host without SSH", () => {
    const host = {
      name: "desk",
      ip: "desk.lan",
      port: 22,
      username: "root",
      enableSsh: false,
      pluginSettings: {
        "remote-desktop": { enableRdp: true, rdpPort: 3390 },
      },
      protocolAuth: { rdp: { username: "luke" } },
    } as unknown as Host;
    expect(hostLinkOf(host)).toMatchObject({
      protocol: "rdp",
      port: 3390,
      username: "luke",
    });
  });

  it.each([
    "https://example.com/#add-hos&v=1&address=a",
    "https://example.com/?address=a&v=1",
    "termix://host/4",
    "termix://add-host#address=a",
    "termix://add-host#v=2&address=a",
    "termix://add-host#v=1",
    "termix://add-host#v=1&address=a%20b",
    "termix://add-host#v=1&address=a%3Brm",
    "termix://add-host#v=1&address=a&port=0",
    "termix://add-host#v=1&address=a&port=70000",
    "termix://add-host#v=1&address=a&port=2.5",
    "termix://add-host#v=1&address=a&user=x%0Ay",
    "termix://add-host#v=1&address=a&name=x%E2%80%AEy",
    "termix://add-host#v=1&address=a&protocol=S%20H",
    `termix://add-host#v=1&address=${"a".repeat(300)}`,
    `termix://add-host#v=1&address=a&x=${"a".repeat(3000)}`,
  ])("refuses %s", (raw) => {
    expect(parseHostLink(raw)).toBeNull();
  });

  it("ignores keys it does not know, including secrets", () => {
    expect(
      parseHostLink("termix://add-host#v=1&address=a&password=x&tag=t&tag=t"),
    ).toEqual({
      name: "",
      address: "a",
      port: undefined,
      protocol: "ssh",
      username: "",
      tags: ["t"],
    });
  });
});

describe("opening a link", () => {
  it("asks for the add host form and nothing else", () => {
    expect(openHostLink(appHostLink(link))).toBe(true);
    expect(takePendingManageRequest()).toEqual({
      kind: "host",
      hostId: null,
      draft: {
        name: link.name,
        ip: link.address,
        port: 2222,
        username: "deploy",
        tags: link.tags,
        protocol: "ssh",
      },
    });
    expect(openHostLink("termix://host/3")).toBe(false);
    expect(takePendingManageRequest()).toBeNull();
  });

  it("takes the fragment off the address and keeps it until it is heard", () => {
    const web = webHostLink(window.location.origin, link);
    window.location.hash = web.slice(web.indexOf("#"));
    captureAddHostLink();
    expect(window.location.hash).toBe("");

    const heard = vi.fn();
    const stop = onAddHostLink(heard);
    expect(parseHostLink(heard.mock.calls[0][0])).toEqual(link);
    stop();
    onAddHostLink(heard)();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("fills an SSH form", () => {
    const form = applyHostDraft(createHostEditorForm(null), {
      ip: "10.0.0.5",
      port: 2222,
      username: "deploy",
      tags: ["prod"],
      protocol: "ssh",
    });
    expect(form).toMatchObject({
      ip: "10.0.0.5",
      sshPort: 2222,
      username: "deploy",
      tags: ["prod"],
      password: "",
    });
  });

  it("switches on the protocol of the link with its port and user", () => {
    const draft = { ip: "d", port: 3390, username: "luke", protocol: "rdp" };
    const form = applyHostDraft(createHostEditorForm(null), draft);
    expect(form.sshPort).toBe(22);
    expect(form.pluginSettings["remote-desktop"]).toEqual({
      enableRdp: true,
      rdpPort: 3390,
    });
    expect(form.protocolAuth.rdp.username).toBe("luke");
    expect(draftProtocolFlags(draft, { enableSsh: true })).toEqual({
      enableSsh: false,
      enableRdp: true,
    });
    expect(Object.values(draftOwnKeys(draft))).toEqual([[]]);
  });

  it("leaves the port alone for a protocol this server lacks", () => {
    const form = applyHostDraft(createHostEditorForm(null), {
      ip: "d",
      port: 5900,
      protocol: "nope",
    });
    expect(form.sshPort).toBe(22);
  });
});
