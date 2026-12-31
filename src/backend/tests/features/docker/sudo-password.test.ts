import { describe, expect, it, vi } from "vitest";

vi.mock("../../../hosts/connect/connections.js", () => ({
  createHostConnections: () => ({
    resolveHost: async (id: number, userId: string) => ({
      id,
      userId,
      ip: "10.0.0.7",
      port: 22,
      username: "ops",
      password: "login-pw",
      sudoPassword: "sudo-pw",
    }),
  }),
  sshAuthTypes: {},
}));

const { createFeatureSsh } = await import("../../../features/ssh.js");
const { readDockerCli } =
  await import("../../../features/docker/host-settings.js");
const { DisposableBag } = await import("../../../plugins/disposables.js");
const { runAsActor } = await import("../../../plugins/actor.js");

describe("docker with sudo", () => {
  it("uses the sudo password saved on the host", async () => {
    const ssh = createFeatureSsh(
      "docker",
      new DisposableBag("docker"),
      async () => undefined,
    );
    const ctx = {
      ssh,
      currentActor: () => "user-1",
      settings: { getAll: async () => ({ dockerSudo: "password" }) },
    } as unknown as Parameters<typeof readDockerCli>[0];
    const cli = await runAsActor("user-1", "request", () =>
      readDockerCli(ctx, 7),
    );
    expect(cli).toMatchObject({ sudo: "password", sudoPassword: "sudo-pw" });
  });
});
