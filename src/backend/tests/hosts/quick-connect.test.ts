import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  credential: null as Record<string, unknown> | null,
  mayReveal: true,
}));

vi.mock("../../hosts/usable-credential.js", () => ({
  findUsableCredential: async () => state.credential,
  canRevealCredential: async () => state.mayReveal,
}));

const { quickConnectHost } = await import("../../hosts/quick-connect.js");

const asked = {
  ip: "10.0.0.5",
  port: 22,
  username: "me",
  authType: "credential",
  credentialId: 4,
};

beforeEach(() => {
  state.mayReveal = true;
  state.credential = {
    username: "root",
    authType: "key",
    privateKey: "private",
    certPublicKey: "ssh-ed25519-cert",
  };
});

it("uses a saved login with its certificate", async () => {
  expect(await quickConnectHost("u1", asked)).toMatchObject({
    host: {
      name: "root@10.0.0.5:22",
      username: "root",
      authType: "key",
      key: "private",
      certPublicKey: "ssh-ed25519-cert",
    },
  });
});

it("never sends a login the person may only use", async () => {
  state.mayReveal = false;
  const answer = await quickConnectHost("u1", {
    ...asked,
    overrideCredentialUsername: true,
  });
  expect(answer).toMatchObject({
    host: { authType: "credential", credentialId: 4, username: "me" },
  });
  expect(JSON.stringify(answer)).not.toMatch(/private|cert"|root/);
});

it("says when the saved login is gone", async () => {
  state.credential = null;
  expect(await quickConnectHost("u1", asked)).toMatchObject({ status: 404 });
});

it("takes a typed login as it is", async () => {
  expect(
    await quickConnectHost("u1", {
      ...asked,
      authType: "password",
      password: "typed",
    }),
  ).toMatchObject({ host: { username: "me", password: "typed" } });
});
