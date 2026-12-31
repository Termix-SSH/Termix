import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { startServer, type TestServer } from "./helpers.js";
import { TestSqliteDatabase } from "../../database/repositories/test-support.js";
import { UserPictureRepository } from "../../../database/repositories/user-picture-repository.js";
import { outboundRequest } from "../../../network/outbound-request.js";
import { syncProfilePicture } from "../../../auth/profile-picture.js";
import { setOidcFetch } from "../../../features/sso/oidc-protocol.js";
import { pictureLoader } from "../../../features/sso/picture.js";
import type { PictureLoader } from "../../../auth/types.js";
import type { OidcConfig } from "../../../features/sso/types.js";

const h = vi.hoisted(() => ({ repository: null as unknown }));

vi.mock("../../../database/repositories/factory.js", async (actual) => ({
  ...(await actual<object>()),
  createCurrentUserPictureRepository: () => h.repository,
}));

/** A small OpenID provider on this machine, reached the way a real one is. */
interface Provider {
  url: string;
  /** What userinfo answers. */
  claims: Record<string, unknown>;
  /** Requests for pictures, with the token they carried. */
  hits: Array<{ path: string; authorization: string | undefined }>;
  close: () => Promise<void>;
}

async function startProvider(): Promise<Provider> {
  const { exportJWK, generateKeyPair, SignJWT } = await import("jose");
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const png = await sharp({
    create: { width: 300, height: 300, channels: 3, background: "#c00" },
  })
    .png()
    .toBuffer();
  const provider = { claims: {}, hits: [] } as unknown as Provider;
  let nonce = "";

  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url!, provider.url).pathname;
    const json = (body: unknown) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };
    if (path === "/authorize") {
      nonce = new URL(req.url!, provider.url).searchParams.get("nonce") ?? "";
      return res.end();
    }
    if (path === "/.well-known/openid-configuration") {
      return json({
        jwks_uri: `${provider.url}/jwks`,
        userinfo_endpoint: `${provider.url}/userinfo`,
      });
    }
    if (path === "/jwks") return json({ keys: [jwk] });
    if (path === "/token") {
      const idToken = await new SignJWT({ sub: "sub-1", nonce })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(provider.url)
        .setAudience("termix")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      return json({ access_token: "access-token", id_token: idToken });
    }
    if (path === "/userinfo") {
      return json({ sub: "sub-1", name: "Alice", ...provider.claims });
    }

    provider.hits.push({ path, authorization: req.headers.authorization });
    if (path === "/private.png" && !req.headers.authorization) {
      res.statusCode = 401;
      return res.end();
    }
    if (path === "/huge.png") {
      res.write(png);
      return res.end(Buffer.alloc(2 * 1024 * 1024));
    }
    if (path === "/picture.svg") {
      res.setHeader("content-type", "image/png");
      return res.end('<svg xmlns="http://www.w3.org/2000/svg"/>');
    }
    res.setHeader("content-type", "image/png");
    res.end(png);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  provider.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  provider.close = () =>
    new Promise<void>((resolve) => server.close(() => resolve()));
  return provider;
}

let provider: Provider;
let termix: TestServer;
let adapter: TestSqliteDatabase;
let pictures: UserPictureRepository;

beforeEach(async () => {
  provider = await startProvider();
  termix = await startServer();
  setOidcFetch(outboundRequest);
  adapter = new TestSqliteDatabase("sqlite");
  pictures = new UserPictureRepository(await adapter.connect());
  await adapter.exec(
    "INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'hash')",
  );
  h.repository = pictures;
});

afterEach(async () => {
  await termix.close();
  await provider.close();
  await adapter.close();
});

interface Identity {
  name?: string;
  picture?: PictureLoader | null;
}

/** Signs in through the provider and returns what core was handed. */
async function signIn(): Promise<Identity> {
  const created = await termix.request("POST", "/providers", {
    body: {
      name: "Local",
      type: "oidc",
      config: {
        client_id: "termix",
        client_secret: "secret",
        issuer_url: provider.url,
        authorization_url: `${provider.url}/authorize`,
        token_url: `${provider.url}/token`,
        identifier_path: "sub",
        name_path: "name",
        scopes: "openid profile",
      },
    },
  });
  expect(created.status).toBe(201);
  const method = termix.mock.auth.loginMethods[0] as unknown as {
    callback: (request: unknown) => Promise<Identity>;
  };
  const original = method.callback.bind(method);
  let identity: Identity | null = null;
  method.callback = async (request) => (identity = await original(request));

  const started = await termix.request(
    "GET",
    `/start?provider=${created.body.id}`,
    { headers: { referer: "https://termix.test/login" } },
  );
  const authorize = new URL(started.location!);
  await fetch(authorize);
  const cookie = started.setCookie
    .find((value) => value.startsWith("tmxp_sso_binding="))!
    .split(";")[0];
  const done = await termix.request(
    "GET",
    `/callback?code=abc&state=${authorize.searchParams.get("state")}`,
    { headers: { cookie } },
  );
  expect(done.status).toBe(200);
  return identity!;
}

async function signInWithPicture(picture: unknown): Promise<Identity> {
  provider.claims = picture === undefined ? {} : { picture };
  const identity = await signIn();
  await syncProfilePicture("u1", "1", identity.picture ?? null);
  return identity;
}

describe("the picture claim", () => {
  it("is fetched by the server and stored small", async () => {
    await signInWithPicture(`${provider.url}/me.png`);

    const stored = await pictures.findByUserId("u1");
    const meta = await sharp(Buffer.from(stored!.data, "base64")).metadata();
    expect([meta.format, meta.width]).toEqual(["jpeg", 128]);
    expect(provider.hits).toEqual([
      { path: "/me.png", authorization: undefined },
    ]);
  });

  it("sends the access token only when the provider asks for it", async () => {
    await signInWithPicture(`${provider.url}/private.png`);

    expect(provider.hits.map((hit) => hit.authorization)).toEqual([
      undefined,
      "Bearer access-token",
    ]);
    expect(await pictures.findByUserId("u1")).not.toBeNull();
  });

  it.each(["/huge.png", "/picture.svg"])(
    "refuses %s and still signs in",
    async (path) => {
      const identity = await signInWithPicture(`${provider.url}${path}`);
      expect(identity.name).toBe("Alice");
      expect(await pictures.findByUserId("u1")).toBeNull();
    },
  );

  it("refuses a private address outside the provider and still signs in", async () => {
    const port = new URL(provider.url).port;
    const identity = await signInWithPicture(`http://localhost:${port}/me.png`);
    expect(identity.name).toBe("Alice");
    expect(provider.hits).toEqual([]);
    expect(await pictures.findByUserId("u1")).toBeNull();
  });

  it("removes the picture once the claim is gone", async () => {
    await signInWithPicture(`${provider.url}/me.png`);
    await syncProfilePicture("u1", "1", null);
    expect(await pictures.findByUserId("u1")).toBeNull();
  });

  it.each([undefined, 7, "data:image/png;base64,AAAA", "not a url"])(
    "ignores %s",
    (claim) => {
      expect(pictureLoader(claim, {} as OidcConfig, "token")).toBeNull();
    },
  );
});
