import type { AddressInfo } from "node:net";
import { Server, utils } from "ssh2";
import { expect, it, vi } from "vitest";

vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));
vi.mock("../../../sync/withheld-login.js", () => ({
  sharedLoginWithheld: async () => false,
  WITHHELD_LOGIN_MESSAGE: "",
}));

const { connectHost } = await import("../../../hosts/connect/connect-host.js");

it("fails at once when the server hangs up during the login", async () => {
  const server = new Server(
    { hostKeys: [utils.generateKeyPairSync("ed25519").private] },
    (client) => {
      client.on("error", () => {});
      client.on("authentication", () => client.end());
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await expect(
      connectHost(
        {
          id: 0,
          ip: "127.0.0.1",
          port: (server.address() as AddressInfo).port,
          username: "web",
          authType: "password",
          password: "secret",
        },
        { userId: "u1", purpose: "test", profile: "background" },
      ),
    ).rejects.toThrow("The server closed the connection");
  } finally {
    server.close();
  }
}, 3000);
