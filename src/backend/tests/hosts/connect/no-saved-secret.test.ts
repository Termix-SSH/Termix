import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "ssh2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";

const m = vi.hoisted(() => ({
  jumpPort: 0,
}));

/** A saved login with a user name and nothing else. */
const nameOnly = {
  id: 3,
  authType: "password",
  username: "root",
  password: null,
  key: null,
  privateKey: null,
};

vi.mock("../../../hosts/usable-credential.js", () => ({
  findUsableCredential: async () => nameOnly,
}));
vi.mock("../../../hosts/host-resolver.js", () => ({
  resolveHostById: async () => ({
    id: 2,
    name: "jump",
    ip: "127.0.0.1",
    port: m.jumpPort,
    username: "root",
    userId: "alice",
    authType: "credential",
    credentialId: 3,
  }),
}));
vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));

import {
  connectHost,
  SshConnectError,
} from "../../../hosts/connect/connect-host.js";
import { loginPromptFor } from "../../../hosts/connect/login-prompt.js";
import { classifyTestError } from "../../../hosts/connect/test-connection.js";
import type { SshConnectHost } from "../../../hosts/connect/types.js";

let home: string;
let server: LocalSshServer;

beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "termix-no-secret-"));
  server = await startLocalSshServer(home, { password: "typed-pass" });
  m.jumpPort = server.port;
});

afterAll(async () => {
  await server.close();
  rmSync(home, { recursive: true, force: true });
});

function host(overrides: Partial<SshConnectHost>): SshConnectHost {
  return {
    id: 1,
    ip: "127.0.0.1",
    port: server.port,
    username: "root",
    userId: "alice",
    authType: "password",
    ...overrides,
  };
}

/** The error of a connect that never gets as far as the server. */
async function refusedBeforeSending(target: SshConnectHost) {
  const client = new Client();
  const sent = vi.spyOn(client, "connect");
  const error = await connectHost(target, {
    userId: "alice",
    purpose: "test",
    profile: "background",
    client,
  }).then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(sent).not.toHaveBeenCalled();
  expect(error).toBeInstanceOf(SshConnectError);
  return error as SshConnectError;
}

async function runs(target: SshConnectHost) {
  const connection = await connectHost(target, {
    userId: "alice",
    purpose: "test",
    profile: "background",
  });
  connection.dispose();
}

describe.each([
  ["a host's own login", {}],
  ["a saved credential", { authType: "credential", credentialId: 3 }],
])("%s with a user name and no password", (_name, login) => {
  it("asks for the password without trying the server", async () => {
    const error = await refusedBeforeSending(host(login));

    expect(error.code).toBe("missing-secret");
    expect(loginPromptFor(error.outcome)).toEqual({
      status: "auth_required",
      reason: "missing_secret",
    });
    expect(classifyTestError(error)).toBe("no-secret");
  });

  it("connects with the password typed at the prompt", async () => {
    await expect(
      runs(host({ ...login, password: "typed-pass" })),
    ).resolves.toBeUndefined();
  });
});

describe("a jump host with no saved password", () => {
  it("says the jump host needs a password", async () => {
    await expect(
      runs(host({ password: "typed-pass", jumpHosts: [{ hostId: 2 }] })),
    ).rejects.toThrow(/needs a password and none is saved/);
  });
});
