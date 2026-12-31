import { describe, expect, it } from "vitest";
import type { Host } from "@/types/ui-types";
import { hostToSSHHost } from "@/lib/host-to-ssh-host";
import {
  availableProtocols,
  filesSessionId,
} from "@/features/file-manager/host-settings";

const host = (id: string) =>
  ({ id, name: "h", ip: "10.0.0.5", port: 22, username: "u" }) as Host;

describe("hostToSSHHost", () => {
  it("keeps a saved host's row id", () => {
    const saved = hostToSSHHost(host("12"));
    expect(saved.id).toBe(12);
    expect(filesSessionId(saved as never)).toBe("12");
  });

  it("gives each Quick Connect host its own files session", () => {
    const first = hostToSSHHost(host("quick-connect-1"));
    const second = hostToSSHHost(host("quick-connect-2"));
    expect(filesSessionId(first as never)).toBe("quick-connect-1");
    expect(filesSessionId(second as never)).toBe("quick-connect-2");
  });

  it("offers no SFTP on a host with SSH off", () => {
    const ftp = hostToSSHHost({
      ...host("12"),
      enableSsh: false,
      pluginSettings: { "file-manager": { enableFtp: true } },
    });
    expect(availableProtocols(ftp)).toEqual(["ftp"]);
  });

  it("keeps the level a host was shared at", () => {
    const shared = hostToSSHHost({
      ...host("12"),
      isShared: true,
      permissionLevel: "view",
    });
    expect(shared).toMatchObject({ isShared: true, permissionLevel: "view" });
  });
});
