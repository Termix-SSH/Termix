import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers.js";
import { makeAccount } from "./bitwarden-fixture.js";

/** Every value that must never be in an answer or a log line. */
const SECRETS = [
  "tok-3n-of-source",
  "client-s3cret",
  "master-pa55",
  "value-0f-item",
  "refresh-t0ken",
];

const ITEM = "11111111-1111-1111-1111-111111111111";

let server: TestServer;
afterEach(async () => {
  await server?.close();
});

async function setUp() {
  const account = await makeAccount("alice@example.com", "master-pa55");
  const fetch = async (url: string) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "bw-serve.example.com") {
      const item = {
        id: ITEM,
        name: "web-1",
        login: { username: "deploy", password: "value-0f-item" },
      };
      if (pathname === "/status") {
        return Response.json({
          success: true,
          data: { template: { status: "unlocked" } },
        });
      }
      if (pathname.startsWith("/object/item/")) {
        return Response.json({ success: true, data: item });
      }
      return Response.json({ success: true, data: { data: [item] } });
    }
    if (pathname === "/identity/accounts/prelogin") {
      return Response.json({ kdf: 0, kdfIterations: account.kdf.iterations });
    }
    if (pathname === "/identity/connect/token") {
      return Response.json({
        access_token: `h.${Buffer.from(JSON.stringify({ email: account.email })).toString("base64url")}.s`,
        expires_in: 3600,
        refresh_token: "refresh-t0ken",
        Key: account.encryptedUserKey,
        Kdf: 0,
        KdfIterations: account.kdf.iterations,
      });
    }
    return Response.json({ ciphers: [] });
  };
  server = await startServer({ fetch: fetch as never });
}

describe("what the secret source routes answer", () => {
  it("never holds a token, a master password or a secret's value", async () => {
    await setUp();
    const output = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ];
    const answers: string[] = [];
    const seen = new Set<string>();
    const call = async (
      route: string,
      id: string | null,
      body?: unknown,
      query = "",
    ) => {
      seen.add(route);
      const [method, path] = route.split(" ");
      const answer = await server.request(
        method,
        path.replace(":id", id ?? "") + query,
        { body },
      );
      expect(answer.status, route).toBe(200);
      answers.push(JSON.stringify(answer.body));
      return answer.body;
    };
    const create = async (kind: string, host: string, token: string) =>
      (
        await call("POST /", null, {
          name: kind,
          kind,
          baseUrl: `https://${host}`,
          token,
        })
      ).source.id as string;

    const cli = await create(
      "bitwarden-cli",
      "bw-serve.example.com",
      "tok-3n-of-source",
    );
    const vault = await create(
      "bitwarden-vault",
      "vault.example.com",
      JSON.stringify({ ssoIdentifier: "acme" }),
    );
    await call("GET /", null);
    await call("PUT /:id", cli, { name: "Team", token: "tok-3n-of-source" });
    await call("POST /:id/test", cli);
    await call("POST /test-reference", null, {
      reference: "bw://web-1/password",
    });
    await call("GET /:id/items", cli);
    await call("GET /:id/fields", cli, undefined, `?item=${ITEM}`);
    await call("GET /:id/session", vault);
    await call("POST /:id/session/sso", vault);
    await call("POST /:id/session", vault, {
      method: "apikey",
      clientId: "user.1",
      clientSecret: "client-s3cret",
      password: "master-pa55",
    });
    await call("GET /:id/session", vault);
    await call("DELETE /:id/session", vault);
    await call("DELETE /:id", cli);

    // A new route has to be called above as well.
    expect([...seen].sort()).toEqual(server.routes());

    const said = [
      ...answers,
      ...output.flatMap((spy) => spy.mock.calls.map((line) => line.join(" "))),
    ].join("\n");
    for (const secret of SECRETS) expect(said).not.toContain(secret);
    vi.restoreAllMocks();
  });
});

describe("changing a secret source", () => {
  it("refuses a login in the address, which everyone it is shared with sees", async () => {
    await setUp();
    const body = {
      name: "kdbx",
      kind: "keepass",
      baseUrl: "https://me:pw@files.example.com/x.kdbx",
      token: JSON.stringify({ masterPassword: "x" }),
    };
    expect((await server.request("POST", "/", { body })).status).toBe(400);
    const made = await server.request("POST", "/", {
      body: { ...body, baseUrl: "https://files.example.com/x.kdbx" },
    });
    const id = made.body.source.id as string;
    for (const change of [{ baseUrl: body.baseUrl }, { name: " " }]) {
      expect(
        (await server.request("PUT", `/${id}`, { body: change })).status,
      ).toBe(400);
    }
  });

  it("leaves nothing behind when the token can't be saved", async () => {
    await setUp();
    vi.spyOn(server.mock.ctx.secrets, "set").mockRejectedValue(
      new Error("disk full"),
    );
    const made = await server.request("POST", "/", {
      body: {
        name: "Team",
        baseUrl: "https://connect.example.com",
        token: "tok-3n-of-source",
      },
    });
    expect(made.status).toBe(500);
    expect((await server.request("GET", "/")).body.sources).toEqual([]);
    vi.restoreAllMocks();
  });
});
