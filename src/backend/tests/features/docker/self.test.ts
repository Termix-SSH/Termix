import { describe, expect, it, vi } from "vitest";
import { FakeClient } from "./fake-ssh.js";

const ID = "3169279202df4d1914e169ee97d25637f940d97083ab31ce796635749fa413a5";
const OTHER = "a".repeat(64);
const line = (root: string, at: string) =>
  `7193 7184 8:0 ${root} ${at} rw,relatime - ext4 /dev/sda rw\n`;

vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  readFileSync: () =>
    line(
      "/var/lib/docker/containers/3169279202df4d1914e169ee97d25637f940d97083ab31ce796635749fa413a5/hostname",
      "/etc/hostname",
    ),
}));

const { containerIdIn, ownService, runsTermix } =
  await import("../../../features/docker/self.js");

describe("Termix's own container", () => {
  it.each([
    [
      "Docker",
      line(`/var/lib/docker/containers/${ID}/resolv.conf`, "/etc/resolv.conf"),
    ],
    [
      "rootless Docker",
      line(
        `/home/u/.local/share/docker/containers/${ID}/hostname`,
        "/etc/hostname",
      ),
    ],
    [
      "Podman",
      line(
        `/containers/overlay-containers/${ID}/userdata/hostname`,
        "/etc/hostname",
      ),
    ],
  ])("is found with %s", (_name, mounts) => {
    expect(containerIdIn(mounts)).toBe(ID);
  });

  it("is not one of the containers a plain host runs", () => {
    const shm = `/var/lib/docker/containers/${OTHER}/mounts/shm`;
    expect(containerIdIn(line(shm, shm))).toBeNull();
  });

  it("matches short and full ids only", () => {
    expect(runsTermix(ID.slice(0, 12))).toBe(true);
    expect(runsTermix(ID)).toBe(true);
    expect(runsTermix(ID.slice(0, 4))).toBe(false);
    expect(runsTermix(OTHER)).toBe(false);
  });

  it("names its compose service on the host that runs it", async () => {
    const client = new FakeClient();
    client.reply(/inspect/, { stdout: "tools|termix\n" });
    const session = {
      client: client as never,
      cli: { runtime: "docker", path: null, sudo: "none" },
    } as never;
    expect(await ownService(session)).toEqual({
      project: "tools",
      service: "termix",
    });
    client.reply(/inspect/, { stderr: "No such object", code: 1 });
    expect(await ownService(session)).toBeNull();
  });
});
