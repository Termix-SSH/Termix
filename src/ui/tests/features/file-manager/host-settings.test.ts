import { describe, expect, it } from "vitest";
import {
  canBrowseFiles,
  availableProtocols,
  hostStartPath,
} from "@/features/file-manager/host-settings";

describe("canBrowseFiles", () => {
  it("needs SSH and the plugin turned on for the host", () => {
    expect(canBrowseFiles({ enableSsh: true })).toBe(true);
    expect(canBrowseFiles({ enableSsh: false, connectionType: "telnet" })).toBe(
      false,
    );
    expect(
      canBrowseFiles({
        enableSsh: true,
        pluginSettings: { "file-manager": { enableFileManager: false } },
      }),
    ).toBe(false);
    expect(canBrowseFiles(null)).toBe(false);
  });
});
describe("protocols", () => {
  const all = {
    "file-manager": { enableFtp: true, enableWebdav: true, enableSmb: true },
  };

  it("lists SFTP first, then the others in a fixed order", () => {
    expect(
      availableProtocols({ enableSsh: true, pluginSettings: all }),
    ).toEqual(["sftp", "ftp", "webdav", "smb"]);
    expect(
      availableProtocols({
        enableSsh: false,
        pluginSettings: { "file-manager": { enableSmb: true } },
      }),
    ).toEqual(["smb"]);
  });

  it("opens a Quick Connect host only on its own protocol", () => {
    const quick = (protocol: string) => ({
      pluginSettings: all,
      quickConnectLogin: { protocol },
    });
    expect(availableProtocols(quick("webdav"))).toEqual(["webdav"]);
    expect(availableProtocols(quick("smb"))).toEqual(["smb"]);
    expect(availableProtocols(quick("rdp"))).toEqual([
      "sftp",
      "ftp",
      "webdav",
      "smb",
    ]);
  });
});

describe("hostStartPath (#33)", () => {
  const withPath = (defaultPath: unknown) => ({
    pluginSettings: { "file-manager": { defaultPath } },
  });

  it("opens home when no path is set", () => {
    expect(hostStartPath(withPath(undefined))).toBe("");
    expect(hostStartPath(withPath(""))).toBe("");
    expect(hostStartPath(null)).toBe("");
  });

  it("treats the old saved default / as home", () => {
    expect(hostStartPath(withPath("/"))).toBe("");
    expect(hostStartPath(withPath(" / "))).toBe("");
  });

  it("keeps a real folder", () => {
    expect(hostStartPath(withPath("/var/www"))).toBe("/var/www");
    expect(hostStartPath(withPath("~/src"))).toBe("~/src");
  });
});
