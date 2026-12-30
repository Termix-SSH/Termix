import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";
import { generateSshKeyPair } from "../../../plugins/sdk/ssh-keys.js";

const m = vi.hoisted(() => ({
  credential: null as Record<string, unknown> | null,
  resolveError: null as Error | null,
  connectError: null as Error | null,
  add: async (): Promise<boolean> => true,
  added: [] as unknown[][],
  disposed: 0,
}));

vi.mock("../../../logging/logger.js", () => ({
  authLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../hosts/usable-credential.js", () => ({
  findUsableCredential: async () => m.credential,
}));
vi.mock("../../../hosts/connect/connect-host.js", () => {
  class SshHostNotFoundError extends Error {}
  class SshConnectError extends Error {}
  return {
    SshHostNotFoundError,
    SshConnectError,
    resolveConnectHost: async (id: number) => {
      if (m.resolveError) throw m.resolveError;
      return { id };
    },
    connectHost: async () => {
      if (m.connectError) throw m.connectError;
      return { client: {}, dispose: () => m.disposed++ };
    },
  };
});
vi.mock("../../../credentials/change/remote.js", () => ({
  RemoteLogin: {
    open: async () => ({
      addKey: (...args: unknown[]) => {
        m.added.push(args);
        return m.add();
      },
    }),
  },
}));

const { registerCredentialKeyRoutes, isPublicKeyLine, credentialPublicKey } =
  await import("../../../credentials/routes/credential-key-routes.js");
const { RemoteError } = await import("../../../credentials/change/types.js");
const { SshHostNotFoundError } =
  await import("../../../hosts/connect/connect-host.js");

const pass: RequestHandler = (_req, _res, next) => next();
let server: http.Server | null = null;
let base = "";

beforeEach(async () => {
  m.credential = null;
  m.resolveError = null;
  m.connectError = null;
  m.add = async () => true;
  m.added = [];
  m.disposed = 0;
  const router = express.Router();
  const auth: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = "u1";
    next();
  };
  registerCredentialKeyRoutes(router, auth, pass, pass);
  const app = express();
  app.use(express.json());
  app.use("/cred", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

async function post(path: string, body: unknown) {
  const response = await fetch(`${base}/cred${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const PRIVATE_MARK = ["PRIVATE", "KEY"].join(" ");

describe("isPublicKeyLine", () => {
  it("takes authorized_keys lines and nothing else", () => {
    expect(isPublicKeyLine("ssh-ed25519 AAAAC3Nz me@box")).toBe(true);
    expect(isPublicKeyLine("ecdsa-sha2-nistp256 AAAA=")).toBe(true);
    expect(isPublicKeyLine("ssh-rsa AAAA\nssh-rsa BBBB")).toBe(false);
    expect(isPublicKeyLine(`-----BEGIN ${PRIVATE_MARK}-----`)).toBe(false);
    expect(isPublicKeyLine(42)).toBe(false);
    expect(isPublicKeyLine(`ssh-rsa ${"A".repeat(20000)}`)).toBe(false);
  });
});

describe("credentialPublicKey", () => {
  it("uses the saved public key, else reads it from the private key", () => {
    const pair = generateSshKeyPair("ssh-ed25519");
    expect(credentialPublicKey({ publicKey: " ssh-ed25519 AAAA x " })).toBe(
      "ssh-ed25519 AAAA x",
    );
    expect(
      credentialPublicKey({ publicKey: "junk", privateKey: pair.privateKey }),
    ).toBe(pair.publicKey.split(" ").slice(0, 2).join(" "));
    expect(credentialPublicKey({ key: null })).toBeNull();
  });
});

describe("POST /keys/generate", () => {
  it("makes each key kind", async () => {
    for (const type of ["ssh-ed25519", "ecdsa-sha2-nistp256"]) {
      const res = await post("/keys/generate", { type, comment: "me" });
      expect(res.status).toBe(200);
      expect(res.body.publicKey.startsWith(type)).toBe(true);
      expect(res.body.privateKey).toContain(PRIVATE_MARK);
    }
  });

  it("answers other requests while it makes a big RSA key", async () => {
    const order: string[] = [];
    await Promise.all([
      post("/keys/generate", { type: "ssh-rsa", bits: 4096 }).then((res) => {
        order.push("key");
        expect(res.body.keyType).toBe("ssh-rsa");
      }),
      post("/keys/public", {}).then(() => order.push("other")),
    ]);
    expect(order).toEqual(["other", "key"]);
  });

  it("refuses unknown kinds and odd RSA sizes", async () => {
    expect((await post("/keys/generate", { type: "ssh-dss" })).status).toBe(
      400,
    );
    expect(
      (await post("/keys/generate", { type: "ssh-rsa", bits: 1024 })).status,
    ).toBe(400);
  });
});

describe("POST /keys/public", () => {
  it("returns the public half of a private key", async () => {
    const pair = generateSshKeyPair("ssh-ed25519", { passphrase: "pp" });
    const res = await post("/keys/public", {
      privateKey: pair.privateKey,
      passphrase: "pp",
    });
    expect(res.status).toBe(200);
    expect(res.body.publicKey.startsWith("ssh-ed25519 ")).toBe(true);
  });

  it("answers 400 for a key it cannot read", async () => {
    const res = await post("/keys/public", { privateKey: "nope" });
    expect(res).toEqual({
      status: 400,
      body: { error: "The key could not be read" },
    });
  });
});

describe("the addresses phone app 1.6 calls", () => {
  it("makes a key and reads its public half", async () => {
    const made = await post("/generate-key-pair", {
      keyType: "ssh-rsa",
      keySize: 2048,
      passphrase: "pp",
    });
    expect(made.status).toBe(200);
    expect(made.body.publicKey.startsWith("ssh-rsa ")).toBe(true);
    const read = await post("/generate-public-key", {
      privateKey: made.body.privateKey,
      keyPassword: "pp",
    });
    expect(read.body.publicKey.split(" ")[1]).toBe(
      made.body.publicKey.split(" ")[1],
    );
    expect(
      (await post("/generate-key-pair", { keyType: "ssh-rsa", keySize: 1024 }))
        .status,
    ).toBe(400);
  });
});

describe("POST /:id/deploy", () => {
  it("adds the key with its own comment and hangs up", async () => {
    m.credential = { publicKey: "ssh-ed25519 AAAA me'; rm -rf ~" };
    const res = await post("/3/deploy", { hostId: 9 });
    expect(res).toEqual({ status: 200, body: { ok: true, added: true } });
    expect(m.added).toEqual([
      [{ publicKey: "ssh-ed25519 AAAA me'; rm -rf ~" }, null],
    ]);
    expect(m.disposed).toBe(1);
  });

  it("says when the key was already there", async () => {
    m.credential = { publicKey: "ssh-ed25519 AAAA" };
    m.add = async () => false;
    expect((await post("/3/deploy", { hostId: 9 })).body).toEqual({
      ok: true,
      added: false,
    });
  });

  it("answers 404 for a credential or host the user cannot use", async () => {
    expect((await post("/3/deploy", { hostId: 9 })).status).toBe(404);
    m.credential = { publicKey: "ssh-ed25519 AAAA" };
    m.resolveError = new SshHostNotFoundError("gone");
    expect((await post("/3/deploy", { hostId: 9 })).status).toBe(404);
  });

  it("refuses bad ids and credentials with no public key", async () => {
    expect((await post("/x/deploy", { hostId: 9 })).status).toBe(400);
    m.credential = { password: "pw" };
    expect((await post("/3/deploy", { hostId: 9 })).status).toBe(400);
  });

  it("gives a reason code, never error text, when it cannot connect", async () => {
    m.credential = { publicKey: "ssh-ed25519 AAAA" };
    m.connectError = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1"), {
      code: "ECONNREFUSED",
    });
    expect(await post("/3/deploy", { hostId: 9 })).toEqual({
      status: 502,
      body: { ok: false, reason: "refused" },
    });
  });

  it.each([
    ["keys-write", new RemoteError("keys-write")],
    ["command", new Error("No response from server")],
  ])("answers %s when the host fails", async (reason, error) => {
    m.credential = { publicKey: "ssh-ed25519 AAAA" };
    m.add = async () => {
      throw error;
    };
    expect(await post("/3/deploy", { hostId: 9 })).toEqual({
      status: 502,
      body: { ok: false, reason },
    });
    expect(m.disposed).toBe(1);
  });
});
