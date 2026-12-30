import { createVerify, generateKeyPairSync } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginFetchInit } from "../../../plugins/sdk/backend.js";

// The thread runs the built worker.js, which a test run does not have.
vi.mock("../../../features/secret-sources/keepass/open.js", async () => ({
  openKeepassFile: (
    await import("../../../features/secret-sources/keepass/read-file.js")
  ).readKeepassFile,
}));

import {
  awsSecretsManagerProvider,
  parseAwsReference,
  regionOf,
} from "../../../features/secret-sources/providers/aws-secrets-manager.js";
import { signV4 } from "../../../network/cloud-sign-in.js";
import {
  azureKeyVaultProvider,
  azureVaultScope,
  parseAzureReference,
} from "../../../features/secret-sources/providers/azure-key-vault.js";
import {
  gcpSecretManagerProvider,
  parseGcpReference,
} from "../../../features/secret-sources/providers/gcp-secret-manager.js";
import {
  clearKeepassCache,
  keepassProvider,
  MAX_FILE_BYTES,
  parseKeepassReference,
} from "../../../features/secret-sources/providers/keepass.js";
import {
  kindsForScheme,
  PROVIDERS,
} from "../../../features/secret-sources/providers/index.js";
import { kdbxFile, MASTER } from "./keepass-fixture.js";

const json = (body: unknown, status = 200) => Response.json(body, { status });

const source = (credential: unknown, baseUrl: string) => ({
  baseUrl,
  credential:
    typeof credential === "string" ? credential : JSON.stringify(credential),
  allowedPrivateHosts: ["nas.lan"],
});

type Fake = (url: string, init: PluginFetchInit) => Promise<Response>;
const fake = (answer: (url: string, init: PluginFetchInit) => Response) =>
  vi.fn<Fake>(async (url, init) => answer(url, init));

/** Every request may reach only what the admin listed, and has an end. */
function expectGuarded(fetch: ReturnType<typeof fake>): void {
  expect(fetch).toHaveBeenCalled();
  for (const [, init] of fetch.mock.calls) {
    expect(init.allowPrivateHosts).toEqual(["nas.lan"]);
    expect(init.timeoutMs).toBeGreaterThan(0);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  }
}

describe("every provider", () => {
  it("has its own scheme, except the two Bitwarden vault kinds", () => {
    const schemes = PROVIDERS.filter((p) => p.kind !== "bitwarden-vault").map(
      (p) => p.scheme,
    );
    expect(new Set(schemes).size).toBe(schemes.length);
    expect(kindsForScheme("bw")).toEqual(["bitwarden-cli", "bitwarden-vault"]);
  });
});

describe("AWS Secrets Manager", () => {
  const src = source(
    { accessKeyId: "AK", secretAccessKey: "SK-hidden" },
    "https://secretsmanager.us-east-1.amazonaws.com",
  );
  const read = (fetch: Fake, reference: string) =>
    awsSecretsManagerProvider.resolve(
      fetch,
      src,
      parseAwsReference(reference)!,
    );

  it("signs like botocore", () => {
    // Reference value from botocore SigV4Auth for the same request.
    const headers = signV4({
      method: "POST",
      url: "https://secretsmanager.eu-west-1.amazonaws.com/",
      region: "eu-west-1",
      service: "secretsmanager",
      headers: {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": "secretsmanager.GetSecretValue",
      },
      body: '{"SecretId":"prod/db"}',
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      sessionToken: "tok123",
      now: new Date("2026-11-20T20:25:00Z"),
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261120/eu-west-1/secretsmanager/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=93030386b15bf38bbf86200d52c00a994d85a77d2c1e8c825b4a8b0d342481db",
    );
  });

  it("parses references and finds the region", () => {
    expect(parseAwsReference("aws-sm://prod%2Fdb#password")).toEqual({
      secretId: "prod/db",
      key: "password",
    });
    expect(parseAwsReference("aws-sm://prod/db")).toEqual({
      secretId: "prod/db",
      key: "",
    });
    for (const bad of ["aws-sm://", "aws-sm://%", "vault://a/b#c"]) {
      expect(parseAwsReference(bad)).toBeNull();
    }
    expect(
      regionOf("https://secretsmanager.ap-south-1.amazonaws.com", ""),
    ).toBe("ap-south-1");
    expect(
      regionOf(
        "https://secretsmanager-fips.us-gov-west-1.amazonaws.com",
        undefined,
      ),
    ).toBe("us-gov-west-1");
    expect(regionOf("http://localstack:4566", "eu-north-1")).toBe("eu-north-1");
    expect(regionOf("http://localstack:4566", undefined)).toBe("us-east-1");
  });

  it("reads a secret and one key of a JSON secret", async () => {
    const fetch = fake((_url, init) => {
      const headers = init.headers as Record<string, string>;
      expect(headers["x-amz-target"]).toBe("secretsmanager.GetSecretValue");
      expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
      expect(JSON.stringify(init)).not.toContain("SK-hidden");
      return json({ SecretString: '{"password":"s3cret","port":5432}' });
    });
    expect(await read(fetch, "aws-sm://prod/db#password")).toBe("s3cret");
    expect(await read(fetch, "aws-sm://prod/db#port")).toBe("5432");
    expect(await read(fetch, "aws-sm://prod/db")).toContain("s3cret");
    for (const key of ["nope", "toString"]) {
      const failed = read(fetch, `aws-sm://prod/db#${key}`);
      await expect(failed).rejects.toThrow(`Key "${key}" not found`);
      await expect(failed).rejects.not.toThrow("s3cret");
    }
    expectGuarded(fetch);
  });

  it("reads a binary secret, and never repeats a text one in an error", async () => {
    const binary = fake(() =>
      json({ SecretBinary: Buffer.from("raw").toString("base64") }),
    );
    expect(await read(binary, "aws-sm://bin")).toBe("raw");
    const text = read(
      fake(() => json({ SecretString: "just-s3cret" })),
      "aws-sm://text#key",
    );
    await expect(text).rejects.toThrow("is not JSON");
    await expect(text).rejects.not.toThrow("just-s3cret");
    await expect(
      read(
        fake(() => json({})),
        "aws-sm://none",
      ),
    ).rejects.toThrow("has no value");
  });

  it("says what AWS refused, only when it is an error name", async () => {
    await expect(
      read(
        fake(() =>
          json({ __type: "com.amazonaws#ResourceNotFoundException" }, 400),
        ),
        "aws-sm://gone",
      ),
    ).rejects.toThrow(/HTTP 400 ResourceNotFoundException$/);
    await expect(
      read(
        fake(() => json({ __type: "<b>any text</b>" }, 400)),
        "aws-sm://gone",
      ),
    ).rejects.toThrow(/HTTP 400$/);
    await expect(
      read(
        fake(() => new Response("oops", { status: 500 })),
        "aws-sm://gone",
      ),
    ).rejects.toThrow(/HTTP 500$/);
  });

  it("tests the login, and needs both parts of it", async () => {
    const fetch = fake(() => json({ SecretList: [{}] }));
    expect(await awsSecretsManagerProvider.test(fetch, src)).toContain(
      "secrets found",
    );
    await expect(
      awsSecretsManagerProvider.test(fetch, source({ accessKeyId: "AK" }, "")),
    ).rejects.toThrow("needs an access key id");
  });
});

describe("Azure Key Vault", () => {
  const vault = "https://my-vault.vault.azure.net";
  const creds = { tenantId: "tenant-1", clientId: "app", clientSecret: "pw" };

  it("asks for a token of the cloud the vault is in", () => {
    expect(azureVaultScope(vault)).toBe("https://vault.azure.net/.default");
    expect(azureVaultScope("https://v.vault.azure.cn")).toBe(
      "https://vault.azure.cn/.default",
    );
    expect(azureVaultScope("https://v.vault.usgovcloudapi.net")).toBe(
      "https://vault.usgovcloudapi.net/.default",
    );
  });

  function azure(extra: (url: string) => Response | null = () => null) {
    return fake((url, init) => {
      if (url.endsWith("/tenant-1/oauth2/v2.0/token")) {
        const body = new URLSearchParams(init.body as string);
        expect(body.get("scope")).toBe("https://vault.azure.net/.default");
        expect(body.get("client_secret")).toBe("pw");
        return json({ access_token: "tok" });
      }
      expect(init.headers).toEqual({ Authorization: "Bearer tok" });
      return extra(url) ?? json({}, 404);
    });
  }

  it("parses references", () => {
    expect(parseAzureReference("azkv://db-password")).toEqual({
      name: "db-password",
      version: "",
    });
    expect(parseAzureReference("azkv://db-password/v2")).toEqual({
      name: "db-password",
      version: "v2",
    });
    for (const bad of [
      "azkv://bad name",
      "azkv://a/b/c",
      "azkv://..",
      "azkv://a/..",
      "azkv://a/%2e%2e%2fkeys",
    ]) {
      expect(parseAzureReference(bad), bad).toBeNull();
    }
  });

  it("reads a secret, with or without a version", async () => {
    const fetch = azure((url) =>
      url === `${vault}/secrets/db-password/v2?api-version=7.4`
        ? json({ value: "s3cret" })
        : url === `${vault}/secrets/db-password?api-version=7.4`
          ? json({ value: "newest" })
          : null,
    );
    const read = (reference: string) =>
      azureKeyVaultProvider.resolve(
        fetch,
        source(creds, `${vault}/`),
        parseAzureReference(reference)!,
      );
    expect(await read("azkv://db-password/v2")).toBe("s3cret");
    expect(await read("azkv://db-password")).toBe("newest");
    await expect(read("azkv://gone")).rejects.toThrow("HTTP 404");
    expect(fetch.mock.calls[0][0]).toBe(
      "https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token",
    );
    expectGuarded(fetch);
  });

  it("signs in to another cloud when the source names one", async () => {
    const fetch = azure(() => json({ value: [] }));
    await azureKeyVaultProvider.test(
      fetch,
      source({ ...creds, authority: "https://login.example.cn/" }, vault),
    );
    expect(fetch.mock.calls[0][0]).toBe(
      "https://login.example.cn/tenant-1/oauth2/v2.0/token",
    );
    expectGuarded(fetch);
  });

  it("refuses a login it cannot use", async () => {
    const fetch = azure();
    const test = (change: object) =>
      azureKeyVaultProvider.test(fetch, source({ ...creds, ...change }, vault));
    await expect(test({ clientSecret: "" })).rejects.toThrow("needs a tenant");
    for (const tenantId of ["..", "a/b", "a?b"]) {
      await expect(test({ tenantId })).rejects.toThrow("not valid");
    }
    expect(fetch).not.toHaveBeenCalled();
    await expect(
      azureKeyVaultProvider.test(
        fake(() => json({})),
        source(creds, vault),
      ),
    ).rejects.toThrow("gave no token");
  });

  it("follows the vault's own next page and no other address", async () => {
    const list = `${vault}/secrets`;
    const elsewhere = [
      "https://evil.example/secrets",
      `${vault}.evil.example/secrets`,
      `${vault}/keys?x=1`,
      "not an address",
    ];
    for (const nextLink of elsewhere) {
      const fetch = azure((url) =>
        url.startsWith(`${list}?maxresults`)
          ? json({
              value: [{ id: `${list}/one` }],
              nextLink: `${list}?$skiptoken=2`,
            })
          : url === `${list}?$skiptoken=2`
            ? json({ value: [{ id: `${list}/two` }], nextLink })
            : null,
      );
      const items = await azureKeyVaultProvider.listItems(
        fetch,
        source(creds, vault),
        { path: "", search: "" },
      );
      expect(items.map((item) => item.reference)).toEqual([
        "azkv://one",
        "azkv://two",
      ]);
      expect(fetch).toHaveBeenCalledTimes(3);
    }
  });
});

describe("Google Cloud Secret Manager", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const account = {
    client_email: "termix@proj.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    project_id: "proj",
  };
  const base = "https://secretmanager.googleapis.com";

  const google = () =>
    fake((url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        const jwt = new URLSearchParams(init.body as string).get("assertion")!;
        const [head, claims, signature] = jwt.split(".");
        expect(
          createVerify("RSA-SHA256")
            .update(`${head}.${claims}`)
            .verify(publicKey, Buffer.from(signature, "base64url")),
        ).toBe(true);
        expect(
          JSON.parse(Buffer.from(claims, "base64url").toString()),
        ).toMatchObject({ iss: account.client_email, aud: url });
        return json({ access_token: "gtok" });
      }
      expect(init.headers).toEqual({ Authorization: "Bearer gtok" });
      return url ===
        `${base}/v1/projects/proj/secrets/db/versions/latest:access`
        ? json({
            payload: { data: Buffer.from("s3cret").toString("base64") },
          })
        : json({}, 404);
    });

  it("parses references", () => {
    expect(parseGcpReference("gcpsm://proj/db")).toEqual({
      project: "proj",
      secret: "db",
      version: "latest",
    });
    expect(parseGcpReference("gcpsm://proj/db/3")?.version).toBe("3");
    for (const bad of [
      "gcpsm://proj",
      "gcpsm://proj/a/1/x",
      "gcpsm://../db",
      "gcpsm://proj/..",
      "gcpsm://proj/a%2Fb",
      "gcpsm://proj/a/1:destroy",
    ]) {
      expect(parseGcpReference(bad), bad).toBeNull();
    }
  });

  it.each([
    ["the key file itself, as the form saves it", JSON.stringify(account)],
    [
      "the key file in a field",
      { serviceAccountJson: JSON.stringify(account) },
    ],
  ])("reads with %s", async (_name, credential) => {
    const fetch = google();
    const src = source(credential, base);
    const read = (reference: string) =>
      gcpSecretManagerProvider.resolve(
        fetch,
        src,
        parseGcpReference(reference)!,
      );
    expect(await read("gcpsm://proj/db")).toBe("s3cret");
    await expect(read("gcpsm://proj/gone")).rejects.toThrow("HTTP 404");
    expect(await gcpSecretManagerProvider.test(fetch, src)).toBe(
      `Signed in as ${account.client_email}`,
    );
    expectGuarded(fetch);
  });

  it("refuses a key file it cannot use, without repeating it", async () => {
    const fetch = google();
    const test = (credential: unknown) =>
      gcpSecretManagerProvider.test(
        fetch,
        source(
          typeof credential === "string"
            ? credential
            : JSON.stringify(credential),
          base,
        ),
      );
    await expect(test("nope")).rejects.toThrow("JSON file from Google");
    await expect(test({ client_email: "a" })).rejects.toThrow("private_key");
    await expect(
      test({ ...account, private_key: "-----BEGIN hidden" }),
    ).rejects.toThrow(/could not be used$/);
    await expect(
      test({ ...account, token_uri: "http://10.0.0.1/token" }),
    ).rejects.toThrow("must be https");
    await expect(
      gcpSecretManagerProvider.listItems(
        fetch,
        source({ ...account, project_id: ".." }, base),
        { path: "", search: "" },
      ),
    ).rejects.toThrow("no project_id");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("KeePass", () => {
  let file: Buffer;
  beforeAll(async () => {
    file = await kdbxFile();
  });
  beforeEach(() => clearKeepassCache());

  const url = "https://dav.example/Passwords.kdbx";
  const src = (extra: Record<string, string> = {}, baseUrl = url) =>
    source({ masterPassword: MASTER, ...extra }, baseUrl);
  const serve = () => fake(() => new Response(new Uint8Array(file)));
  const read = (fetch: Fake, reference: string, from = src()) =>
    keepassProvider.resolve(fetch, from, parseKeepassReference(reference)!);

  it("parses references", () => {
    expect(parseKeepassReference("kdbx://Servers/web%2F1")).toEqual({
      groups: ["Servers"],
      title: "web/1",
      field: "Password",
    });
    expect(parseKeepassReference("kdbx://note#Notes")).toEqual({
      groups: [],
      title: "note",
      field: "Notes",
    });
    for (const bad of ["kdbx://", "kdbx://a//b", "kdbx:///etc/x", "kdbx://%"]) {
      expect(parseKeepassReference(bad), bad).toBeNull();
    }
  });

  it("downloads the file with the web login and reads fields by path", async () => {
    const fetch = serve();
    const from = src({ httpUsername: "me", httpPassword: "dav" });
    const web = "kdbx://Servers/web%2F1";
    expect(await read(fetch, web, from)).toBe("s3cret-value");
    expect(await read(fetch, `${web}#username`, from)).toBe("root");
    expect(await read(fetch, `${web}#UserName`, from)).toBe("root");
    expect(await read(fetch, `${web}#Api`, from)).toBe("key-123");
    expect(await read(fetch, "kdbx://note#notes", from)).toBe("hello");
    await expect(read(fetch, `${web}#toString`, from)).rejects.toThrow(
      'Field "toString" not found',
    );
    for (const gone of ["kdbx://web%2F1", "kdbx://Servers/gone"]) {
      await expect(read(fetch, gone, from)).rejects.toThrow("not found");
    }
    // One download for all of them.
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].headers).toEqual({
      Authorization: `Basic ${Buffer.from("me:dav").toString("base64")}`,
    });
    expectGuarded(fetch);
  });

  it("downloads again after five minutes, a failure or another login", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const fetch = serve();
      const note = "kdbx://note#notes";
      await read(fetch, note);
      vi.setSystemTime(Date.now() + 4 * 60_000);
      await read(fetch, note);
      expect(fetch).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 2 * 60_000);
      await read(fetch, note);
      expect(fetch).toHaveBeenCalledTimes(2);

      for (let i = 0; i < 2; i++) {
        await expect(
          read(fetch, note, src({ masterPassword: "wrong" })),
        ).rejects.toThrow("master password or key file is wrong");
      }
      expect(fetch).toHaveBeenCalledTimes(4);
      // A host taken off the list is not served from memory.
      await read(fetch, note, { ...src(), allowedPrivateHosts: ["nas.lan"] });
      expect(fetch).toHaveBeenCalledTimes(4);
      await read(fetch, note, { ...src(), allowedPrivateHosts: [] });
      expect(fetch).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a download over the limit, with or without a length", async () => {
    const tooLarge = "larger than 10 MB";
    let sent = 0;
    const endless = fake(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              sent += 1024 * 1024;
              controller.enqueue(new Uint8Array(1024 * 1024));
            },
          }),
        ),
    );
    await expect(keepassProvider.test(endless, src())).rejects.toThrow(
      tooLarge,
    );
    expect(sent).toBeLessThan(MAX_FILE_BYTES * 2);
    const declared = fake(
      () =>
        new Response("x", {
          headers: { "content-length": String(MAX_FILE_BYTES + 1) },
        }),
    );
    await expect(keepassProvider.test(declared, src())).rejects.toThrow(
      tooLarge,
    );
  });

  it("tests the file, and says why it did not open", async () => {
    expect(await keepassProvider.test(serve(), src())).toBe(
      "Opened, 3 entries",
    );
    clearKeepassCache();
    await expect(
      keepassProvider.test(
        fake(() => new Response("", { status: 401 })),
        src(),
      ),
    ).rejects.toThrow("HTTP 401");
    const fetch = serve();
    await expect(
      keepassProvider.test(fetch, source({ httpUsername: "me" }, url)),
    ).rejects.toThrow("needs the master password or a key file");
    expect(fetch).not.toHaveBeenCalled();
  });
});
