import {
  createCipheriv,
  createHmac,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveShareableKey } from "../../../features/secret-sources/providers/bitwarden-sm.js";
import { type SymmetricKey } from "../../../features/secret-sources/bitwarden/types.js";
import { clearKeepassCache } from "../../../features/secret-sources/providers/keepass.js";
import { kdbxFile, MASTER } from "./keepass-fixture.js";
import { ALL_PERMISSIONS, startServer, type TestServer } from "./helpers.js";

// The thread runs the built worker.js, which a test run does not have.
vi.mock("../../../features/secret-sources/keepass/open.js", async () => ({
  openKeepassFile: (
    await import("../../../features/secret-sources/keepass/read-file.js")
  ).readKeepassFile,
}));

/** Never allowed in an answer. */
const SECRET = "s3cret-value";
const TOKEN = "tok-of-the-source";

let server: TestServer;
afterEach(() => server?.close());

type Answers = Record<string, unknown>;

/** Answers by path and query, or with a function. Anything else is a 404. */
async function withSource(
  kind: string,
  answers: Answers,
  token = TOKEN,
  baseUrl = "https://secrets.test",
) {
  const calls: string[] = [];
  server = await startServer({
    permissions: [...ALL_PERMISSIONS, "admin.plugins.manage"],
    fetch: async (raw, init) => {
      const url = new URL(raw);
      const path = url.pathname + url.search;
      calls.push(path);
      const answer = answers[path] ?? answers[url.pathname];
      if (typeof answer === "function") return answer(init) as Response;
      const status =
        typeof answer === "number" ? answer : answer === undefined ? 404 : 200;
      return new Response(JSON.stringify(status === 200 ? answer : {}), {
        status,
      });
    },
  });
  const add = (extra: Record<string, unknown> = {}) =>
    server.request("POST", "/", {
      body: { name: "n", kind, baseUrl, token, ...extra },
    });
  const created = await add();
  expect(created.status).toBe(200);
  const id = created.body.source.id as string;
  const items = async (path = "", search = "") => {
    const res = await server.request(
      "GET",
      `/${id}/items?${new URLSearchParams({ path, search })}`,
    );
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    return res;
  };
  const fields = async (item: string) => {
    const res = await server.request(
      "GET",
      `/${id}/fields?${new URLSearchParams({ item })}`,
    );
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    return res;
  };
  return { id, calls, items, fields, add };
}

describe("1Password", () => {
  const answers = {
    "/v1/vaults": [
      { id: "v2", name: "Work" },
      { id: "v1", name: "Infra" },
    ],
    "/v1/vaults/v1/items": [
      { id: "i1", title: "web" },
      { id: "i2", title: "db" },
    ],
    "/v1/vaults/v1/items/i1": {
      fields: [
        { id: "username", label: "username", value: "root" },
        { id: "password", label: "password", value: SECRET },
        { id: "f 1", label: "sudo", value: SECRET },
        { id: "notesPlain", label: "notes" },
      ],
    },
  };

  it("opens vaults, then items, then fields", async () => {
    const { items, fields } = await withSource("onepassword-connect", answers);
    const vaults = (await items()).body.items;
    expect(vaults.map((v: { name: string }) => v.name)).toEqual([
      "Infra",
      "Work",
    ]);
    expect(vaults[0]).toMatchObject({ type: "folder", path: "v1" });
    const found = (await items("v1", "WE")).body.items;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      name: "web",
      type: "item",
      path: "v1/i1",
    });
    expect((await fields("v1/i1")).body.fields).toEqual([
      { name: "username", reference: "op://v1/i1/username" },
      { name: "password", reference: "op://v1/i1/password" },
      { name: "sudo", reference: "op://v1/i1/f%201" },
    ]);
  });

  it("refuses paths it did not give out", async () => {
    const { items, fields, calls } = await withSource(
      "onepassword-connect",
      answers,
    );
    for (const path of ["..", "v1/..", "v1?x=1"]) {
      expect((await items(path)).status).toBe(400);
    }
    for (const item of ["", "v1", "../..", "v1/i1/files"]) {
      expect((await fields(item)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});

describe("HashiCorp Vault", () => {
  const answers = {
    "/v1/sys/internal/ui/mounts": {
      data: {
        secret: {
          "team/kv/": { type: "kv" },
          "ssh/": { type: "ssh" },
        },
      },
    },
    "/v1/team/kv/metadata?list=true": { data: { keys: ["web", "apps/"] } },
    "/v1/team/kv/metadata/apps?list=true": { data: { keys: ["my db"] } },
    "/v1/team/kv/data/apps/my%20db": {
      data: { data: { password: SECRET, "a/b": SECRET, port: 5432 } },
    },
  };

  it("opens KV mounts and folders, then lists keys", async () => {
    const { items, fields } = await withSource("hashicorp-vault", answers);
    expect((await items()).body.items).toMatchObject([
      { name: "team/kv", type: "folder", path: "team%2Fkv" },
    ]);
    expect((await items("team%2Fkv")).body.items).toMatchObject([
      { name: "apps", type: "folder", path: "team%2Fkv/apps" },
      { name: "web", type: "item", path: "team%2Fkv/web" },
    ]);
    const [db] = (await items("team%2Fkv/apps/")).body.items;
    expect(db.path).toBe("team%2Fkv/apps/my%20db");
    const picked = (await fields(db.path)).body.fields;
    expect(picked).toEqual([
      {
        name: "password",
        reference: "vault://team%2Fkv/apps/my%20db#password",
      },
      { name: "a/b", reference: "vault://team%2Fkv/apps/my%20db#a%2Fb" },
    ]);
    const resolve = server.mock.auth.secretResolvers.get("vault")!;
    expect(await resolve("user-1", picked[1].reference)).toBe(SECRET);
  });

  it("lists KV version 1, and an empty folder as empty", async () => {
    const { items } = await withSource("hashicorp-vault", {
      "/v1/old/metadata?list=true": 403,
      "/v1/old?list=true": { data: { keys: ["a"] } },
    });
    expect((await items("old")).body.items).toMatchObject([
      { name: "a", path: "old/a" },
    ]);
    expect((await items("none")).body).toEqual({ items: [], truncated: false });
  });

  it("refuses paths outside of stored secrets", async () => {
    const { items, fields, calls } = await withSource(
      "hashicorp-vault",
      answers,
    );
    for (const path of ["sys/policy", "auth/token", "a/../sys", "a/%zz"]) {
      expect((await items(path)).status, path).toBe(400);
      expect((await fields(path)).status, path).toBe(400);
    }
    expect((await fields("secret")).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe("Infisical", () => {
  const login = { "/api/v1/auth/universal-auth/login": { accessToken: "at" } };
  const credential = JSON.stringify({ clientId: "a", clientSecret: "b" });
  const projects = [
    {
      id: "p1",
      name: "App",
      environments: [{ name: "Production", slug: "prod" }],
    },
  ];

  it("opens projects, environments and folders", async () => {
    const { items, fields, calls } = await withSource(
      "infisical",
      {
        ...login,
        "/api/v1/projects": { projects },
        "/api/v1/folders": { folders: [{ id: "f1", name: "db" }] },
        "/api/v3/secrets/raw": {
          secrets: [{ id: "s1", secretKey: "PASS", secretValue: SECRET }],
        },
      },
      credential,
    );
    expect((await items()).body.items).toMatchObject([
      { name: "App", type: "folder", path: "p1" },
    ]);
    expect((await items("p1")).body.items).toMatchObject([
      { name: "Production", type: "folder", path: "p1/prod" },
    ]);
    expect((await items("p1/prod/apps")).body.items).toMatchObject([
      { name: "db", type: "folder", path: "p1/prod/apps/db", reference: null },
      {
        name: "PASS",
        type: "item",
        reference: "infisical://p1/prod/apps/PASS",
      },
    ]);
    const listed = calls.find((call) => call.startsWith("/api/v3/secrets/raw"));
    expect(listed).toContain("viewSecretValue=false");
    expect(listed).toContain("secretPath=%2Fapps");
    expect((await fields("p1/prod/PASS")).status).toBe(400);
    expect((await items("nope")).status).toBe(400);
    expect((await items("p1//x")).status).toBe(400);
  });

  it("reads projects from an older server", async () => {
    const { items } = await withSource(
      "infisical",
      { ...login, "/api/v1/workspace": { workspaces: projects } },
      credential,
    );
    expect((await items()).body.items).toHaveLength(1);
  });
});

describe("Bitwarden Secrets Manager", () => {
  const encrypt = (plain: string, key: SymmetricKey) => {
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", key.enc, iv);
    const data = Buffer.concat([cipher.update(plain), cipher.final()]);
    const mac = createHmac("sha256", key.mac)
      .update(Buffer.concat([iv, data]))
      .digest();
    return `2.${[iv, data, mac].map((part) => part.toString("base64")).join("|")}`;
  };
  const org = "99999999-2222-4333-8444-555555555555";
  const id = "11111111-2222-4333-8444-555555555555";
  const tokenKey = randomBytes(16);
  const orgKey = randomBytes(64);
  const orgSym = { enc: orgKey.subarray(0, 32), mac: orgKey.subarray(32) };
  const token = `0.${id}.secret:${tokenKey.toString("base64")}`;
  const login = (claims: object) => ({
    access_token: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`,
    encrypted_payload: encrypt(
      JSON.stringify({ encryptionKey: orgKey.toString("base64") }),
      deriveShareableKey(tokenKey, "accesstoken", "sm-access-token"),
    ),
  });

  it("decrypts the names and nothing else", async () => {
    const { items } = await withSource(
      "bitwarden-sm",
      {
        "/identity/connect/token": login({ organization: org }),
        [`/api/organizations/${org}/secrets`]: {
          secrets: [
            {
              id,
              key: encrypt("DB_PASS", orgSym),
              projects: [{ name: encrypt("Prod", orgSym) }],
            },
            { id: org, key: "not encrypted" },
          ],
        },
      },
      token,
    );
    expect((await items()).body.items).toMatchObject([
      { name: org, reference: `bws://${org}`, folder: null },
      { name: "DB_PASS", reference: `bws://${id}`, folder: "Prod" },
    ]);
  });

  it("fails without text when the token names no organization", async () => {
    const { items } = await withSource(
      "bitwarden-sm",
      { "/identity/connect/token": login({}) },
      token,
    );
    const res = await items();
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Could not list the items" });
  });
});

describe("AWS Secrets Manager", () => {
  const credential = JSON.stringify({
    accessKeyId: "AK",
    secretAccessKey: TOKEN,
  });
  type Call = { headers: Record<string, string>; body: string };
  /** Two pages of names, and one JSON secret. */
  const aws = (init: Call) => {
    const body = JSON.parse(init.body);
    switch (init.headers["x-amz-target"].split(".")[1]) {
      case "ListSecrets":
        return Response.json(
          body.NextToken
            ? { SecretList: [{ Name: "prod/api db", ARN: "arn:2" }] }
            : {
                SecretList: [{ Name: "Prod/DB", ARN: "arn:1" }, { ARN: "x" }],
                NextToken: "2",
              },
        );
      default:
        return body.SecretId === "Prod/DB"
          ? Response.json({
              SecretString: JSON.stringify({
                password: SECRET,
                "a/b": SECRET,
                empty: null,
              }),
            })
          : Response.json(
              { __type: "ResourceNotFoundException" },
              { status: 400 },
            );
    }
  };

  it("lists every page, then the keys of a secret", async () => {
    const { items, fields, calls } = await withSource(
      "aws-secrets-manager",
      { "/": aws },
      credential,
    );
    const { body } = await items();
    expect(body.items).toMatchObject([
      { name: "prod/api db", type: "item", path: "prod%2Fapi%20db" },
      { name: "Prod/DB", type: "item", path: "Prod%2FDB", reference: null },
    ]);
    expect(calls).toHaveLength(2);
    // Any part of the name, whatever its case.
    expect((await items("", "db")).body.items).toHaveLength(2);
    expect((await items("", "api")).body.items).toHaveLength(1);
    expect((await items("prod")).status).toBe(400);

    const picked = (await fields(body.items[1].path)).body.fields;
    expect(picked).toEqual([
      { name: "Prod/DB", reference: "aws-sm://Prod/DB" },
      { name: "password", reference: "aws-sm://Prod/DB#password" },
      { name: "a/b", reference: "aws-sm://Prod/DB#a%2Fb" },
    ]);
    const resolve = server.mock.auth.secretResolvers.get("aws-sm")!;
    expect(await resolve("user-1", picked[2].reference)).toBe(SECRET);
    expect((await fields("")).status).toBe(400);
    expect((await fields("gone")).status).toBe(502);
  });

  it("stops at the pages it reads and says there was more", async () => {
    let page = 0;
    const { items } = await withSource(
      "aws-secrets-manager",
      {
        "/": () =>
          Response.json({
            SecretList: Array.from({ length: 60 }, (_, i) => ({
              Name: `s${page}-${i}`,
            })),
            NextToken: String(++page),
          }),
      },
      credential,
    );
    const { body } = await items();
    expect(body.items).toHaveLength(100);
    expect(body.truncated).toBe(true);
    expect(page).toBe(2);
    expect((await items("", "nothing like it")).body.items).toEqual([]);
    expect(page).toBe(52);
  });

  it("says when the key may not list", async () => {
    const { items } = await withSource(
      "aws-secrets-manager",
      {
        "/": () =>
          Response.json({ __type: "AccessDeniedException" }, { status: 400 }),
      },
      credential,
    );
    expect((await items()).body).toEqual({
      error: "Could not list the items",
      denied: true,
    });
  });
});

describe("Azure Key Vault", () => {
  it("lists names as references", async () => {
    const base = "https://secrets.test";
    const { items, fields } = await withSource(
      "azure-key-vault",
      {
        "/tenant/oauth2/v2.0/token": { access_token: "tok" },
        "/secrets": {
          value: [
            { id: `${base}/secrets/db-password` },
            { id: `${base}/secrets/api-key` },
            { id: `${base}/secrets/not%20valid` },
            {},
          ],
        },
      },
      JSON.stringify({
        tenantId: "tenant",
        clientId: "app",
        clientSecret: TOKEN,
      }),
    );
    expect((await items()).body.items).toMatchObject([
      { name: "api-key", type: "item", reference: "azkv://api-key" },
      { name: "db-password", reference: "azkv://db-password" },
    ]);
    expect((await items("", "DB")).body.items).toHaveLength(1);
    expect((await items("x")).status).toBe(400);
    expect((await fields("api-key")).status).toBe(400);
  });
});

describe("Google Cloud Secret Manager", () => {
  it("lists the secrets of the key's own project", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const secrets = "/v1/projects/proj/secrets";
    const { items } = await withSource(
      "gcp-secret-manager",
      {
        "/token": { access_token: "tok" },
        [`${secrets}?pageSize=100`]: {
          secrets: [{ name: "projects/1/secrets/web" }, {}],
          nextPageToken: "p2",
        },
        [`${secrets}?pageSize=100&pageToken=p2`]: {
          secrets: [{ name: "projects/1/secrets/db" }],
        },
      },
      JSON.stringify({
        client_email: "a@b.c",
        private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
        project_id: "proj",
      }),
    );
    expect((await items()).body.items).toMatchObject([
      { name: "db", folder: "proj", reference: "gcpsm://proj/db" },
      { name: "web", folder: "proj", reference: "gcpsm://proj/web" },
    ]);
    expect((await items("", "we")).body.items).toHaveLength(1);
    expect((await items("other")).status).toBe(400);
  });
});

describe("KeePass", () => {
  beforeEach(() => clearKeepassCache());

  it("opens groups, finds entries below them and lists fields", async () => {
    const file = new Uint8Array(await kdbxFile());
    const { items, fields } = await withSource(
      "keepass",
      { "/a.kdbx": () => new Response(file) },
      JSON.stringify({ masterPassword: MASTER }),
      "https://secrets.test/a.kdbx",
    );
    expect((await items()).body.items).toMatchObject([
      { name: "Servers", type: "folder", path: "Servers" },
      { name: "note", type: "item", path: "note", reference: null },
    ]);
    expect((await items("Servers")).body.items).toMatchObject([
      { name: "Old", type: "folder", path: "Servers/Old" },
      { name: "web/1", type: "item", path: "Servers/web%2F1", folder: null },
    ]);
    expect((await items("Servers", "DB")).body.items).toMatchObject([
      { name: "db", type: "item", path: "Servers/Old/db", folder: "Old" },
    ]);
    expect((await items("", "gone")).body.items).toEqual([]);
    expect((await items("%")).status).toBe(400);

    const picked = (await fields("Servers/web%2F1")).body.fields;
    expect(picked).toEqual([
      { name: "password", reference: "kdbx://Servers/web%2F1#password" },
      { name: "username", reference: "kdbx://Servers/web%2F1#username" },
      { name: "Api", reference: "kdbx://Servers/web%2F1#Api" },
    ]);
    const resolve = server.mock.auth.secretResolvers.get("kdbx")!;
    expect(await resolve("user-1", picked[0].reference)).toBe(SECRET);
    for (const bad of ["", "gone", "Servers//x", "note#Notes"]) {
      expect((await fields(bad)).status, bad).toBe(400);
    }
  });

  it("does not say why a file did not open", async () => {
    const { items } = await withSource(
      "keepass",
      { "/a.kdbx": () => new Response(`<p>${SECRET}</p>`.repeat(20)) },
      JSON.stringify({ masterPassword: MASTER }),
      "https://secrets.test/a.kdbx",
    );
    const res = await items();
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Could not list the items" });
  });
});

describe("any source", () => {
  const many = {
    "/v1/vaults": Array.from({ length: 130 }, (_, i) => ({
      id: `v${i}`,
      name: `vault ${String(129 - i).padStart(3, "0")}`,
    })),
  };

  it("cuts a long list by name and says so", async () => {
    const { items } = await withSource("onepassword-connect", many);
    const { body } = await items();
    expect(body.items).toHaveLength(100);
    expect(body.items[0].name).toBe("vault 000");
    expect(body.truncated).toBe(true);
    expect((await items("", "vault 12")).body.truncated).toBe(false);
  });

  it("names the source in references another source would answer", async () => {
    const { items, add, id } = await withSource("hashicorp-vault", {
      "/v1/kv/data/app": { data: { data: { key: SECRET } } },
    });
    const second = (await add()).body.source.id;
    const fieldsOf = async (source: string) =>
      (await server.request("GET", `/${source}/fields?item=kv/app`)).body
        .fields[0].reference;
    expect(await fieldsOf(id)).toBe("vault://kv/app#key");
    expect(await fieldsOf(second)).toBe(`vault://kv/app#key?source=${second}`);
    expect((await items("kv")).status).toBe(200);
  });

  it("answers a failure without the reason", async () => {
    const { items } = await withSource("onepassword-connect", {
      "/v1/vaults": 500,
    });
    const res = await items();
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: "Could not list the items" });
  });

  it("says when the token may not list there", async () => {
    const { items } = await withSource("hashicorp-vault", {
      "/v1/kv/metadata?list=true": 403,
      "/v1/kv?list=true": 403,
    });
    const res = await items("kv");
    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      error: "Could not list the items",
      denied: true,
    });
  });
});
