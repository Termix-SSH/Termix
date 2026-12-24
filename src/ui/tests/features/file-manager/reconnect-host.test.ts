import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SSHHost } from "@/features/file-manager/host-types";

const api = vi.hoisted(() => ({ connectSSH: vi.fn(), getSSHStatus: vi.fn() }));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);

import { reconnectHost } from "@/features/file-manager/reconnect-host";

const host = { id: 9, ip: "h", port: 22, jumpHosts: [{ hostId: 4 }] };
const reconnect = () =>
  reconnectHost("9", host as SSHHost, ((key: string) => key) as never);

describe("reconnectHost", () => {
  beforeEach(() => {
    api.connectSSH.mockReset();
    api.getSSHStatus.mockReset().mockResolvedValue({ connected: false });
  });

  it("leaves a live session alone", async () => {
    api.getSSHStatus.mockResolvedValue({ connected: true });
    await reconnect();
    expect(api.connectSSH).not.toHaveBeenCalled();
  });

  it("takes the answer of SFTP and of the other protocols", async () => {
    api.connectSSH.mockResolvedValueOnce({ status: "success" });
    await reconnect();
    api.connectSSH.mockResolvedValueOnce({ success: true });
    await reconnect();
    expect(api.connectSSH).toHaveBeenCalledWith(
      "9",
      expect.objectContaining({ hostId: 9, jumpHosts: host.jumpHosts }),
    );
  });

  it("fails when the host asks for something first", async () => {
    api.connectSSH.mockResolvedValue({ status: "auth_required" });
    await expect(reconnect()).rejects.toThrow(
      "fileManager.failedToReconnectSSH",
    );
  });
});
