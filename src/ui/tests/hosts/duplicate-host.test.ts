import { afterEach, describe, expect, it, vi } from "vitest";
import type { SSHHostWithStatus } from "@/api/types";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import saved from "./editor/saved-host.json";

const { create, settings, warning, success } = vi.hoisted(() => ({
  create: vi.fn(async () => ({ id: 9 })),
  settings: vi.fn(async () => ({})),
  warning: vi.fn(),
  success: vi.fn(),
}));
vi.mock("@/api/ssh-host-management-api", () => ({ createSSHHost: create }));
vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updatePluginHostSettings: settings,
}));
vi.mock("sonner", () => ({ toast: { success, warning, error: vi.fn() } }));

import { duplicateHost } from "@/hosts/duplicate-host";

const host = (name: keyof typeof saved.read) =>
  sshHostToHost(saved.read[name] as unknown as SSHHostWithStatus);
const t = (key: string) => key;
const sent = () =>
  (create.mock.calls as unknown as [Record<string, unknown>][])[0][0];

afterEach(() => vi.clearAllMocks());

describe("duplicateHost", () => {
  it("copies every setting the editor would save", async () => {
    await duplicateHost(host("agent"), t);
    const source = saved.cases.agent;
    const copy = JSON.parse(JSON.stringify(sent()));
    expect(copy.name).toBe("manage.hostCopyName");
    for (const key of [
      "ip",
      "port",
      "username",
      "authType",
      "parentHostId",
      "tags",
      "careful",
      "color",
      "icon",
      "notes",
      "customFields",
      "connectionOrigin",
      "localOnly",
      "socks5ProxyChain",
      "jumpHosts",
      "portKnockSequence",
      "statusCheckEnabled",
      "statusCheckInterval",
      "forceKeyboardInteractive",
      "sshOptions",
      "defaultOverrides",
    ] as const) {
      expect(copy[key], key).toEqual(source[key]);
    }
  });

  it("asks for a password where the key could not be copied", async () => {
    await duplicateHost(host("key"), t);
    expect(sent().authType).toBe("password");
    expect(sent().key).toBeNull();
    expect(sent().password).toBeNull();
    expect(success).toHaveBeenCalled();
  });

  it("says so when some plugin settings could not be copied", async () => {
    settings.mockRejectedValueOnce(new Error("no"));
    await duplicateHost(
      { ...host("key"), pluginSettings: { docker: { enableDocker: true } } },
      t,
    );
    expect(settings).toHaveBeenCalledWith("docker", 9, { enableDocker: true });
    expect(warning).toHaveBeenCalledWith("hosts.duplicatedHostPartly");
    expect(success).not.toHaveBeenCalled();
  });
});
