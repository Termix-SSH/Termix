import { randomBytes } from "node:crypto";
import net from "node:net";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { selfSignedPair } from "../../tls/test-certs.js";
import {
  directoryAddress,
  directoryTlsOptions,
  openDirectory,
  readStartTlsAnswer,
} from "../../../features/ldap/connection.js";
import type { LdapConfig } from "../../../features/ldap/types.js";
import { startDirectory, type FakeDirectory } from "./fake-directory.js";
import { BOB, configFor, SERVICE } from "./helpers.js";

type Pair = Awaited<ReturnType<typeof selfSignedPair>>;
let localhost: Pair;
let other: Pair;
let directory: FakeDirectory;

beforeAll(async () => {
  localhost = await selfSignedPair("localhost");
  other = await selfSignedPair("ldap.example.com");
});

afterEach(async () => {
  await directory?.close();
});

async function serve(pair: Pair | null, ldaps = false) {
  directory = await startDirectory({
    entries: [SERVICE, BOB],
    ldaps,
    ...(pair ? { tls: { key: pair.privateKey, cert: pair.certificate } } : {}),
  });
}

function config(extra: Partial<LdapConfig>): LdapConfig {
  return { ...configFor(directory.port), host: "localhost", ...extra };
}

/** Opens, binds and closes, the way a sign in starts. */
async function bindOnce(settings: LdapConfig) {
  const open = await openDirectory(settings);
  try {
    await open.bind(SERVICE.dn, "svc");
  } finally {
    open.close();
  }
}

describe.each([
  ["LDAPS", { useTLS: true }, true],
  ["StartTLS", { startTLS: true }, false],
] as const)("%s", (_label, secure, ldaps) => {
  it("refuses a certificate it can't verify, before any password", async () => {
    await serve(localhost, ldaps);
    await expect(bindOnce(config(secure))).rejects.toMatchObject({
      stage: "tls",
      message: expect.stringMatching(/not trusted. Add the CA certificate/),
    });
    expect(directory.binds).toEqual([]);
  });

  it("refuses a trusted certificate for another host", async () => {
    await serve(other, ldaps);
    await expect(
      bindOnce(config({ ...secure, tlsCaCert: other.certificate })),
    ).rejects.toMatchObject({
      stage: "tls",
      message: expect.stringMatching(/altnames/i),
    });
    expect(directory.binds).toEqual([]);
  });

  it("checks the name when the host is an address", async () => {
    await serve(localhost, ldaps);
    await expect(
      bindOnce(
        config({
          ...secure,
          host: "127.0.0.1",
          tlsCaCert: localhost.certificate,
        }),
      ),
    ).rejects.toMatchObject({ stage: "tls" });
  });

  it("trusts the directory's own CA", async () => {
    await serve(localhost, ldaps);
    await bindOnce(config({ ...secure, tlsCaCert: localhost.certificate }));
    expect(directory.binds).toMatchObject([{ dn: SERVICE.dn, secure: true }]);
  });

  it("only skips the check when asked to", async () => {
    await serve(other, ldaps);
    await bindOnce(config({ ...secure, tlsSkipVerify: true }));
    expect(directory.binds).toMatchObject([{ secure: true }]);
  });

  it("fails on a server without TLS and sends no password", async () => {
    await serve(null);
    await expect(bindOnce(config(secure))).rejects.toMatchObject({
      stage: "tls",
    });
    expect(directory.binds).toEqual([]);
  });
});

describe("StartTLS answers", () => {
  const answer = Buffer.from([
    0x30, 0x0c, 0x02, 0x01, 0x01, 0x78, 0x07, 0x0a, 0x01, 0x00, 0x04, 0x00,
    0x04, 0x00,
  ]);

  it("reads the result code once the answer is complete", () => {
    expect(readStartTlsAnswer(answer)).toBe(0);
    expect(readStartTlsAnswer(answer.subarray(0, 1))).toBeNull();
    expect(readStartTlsAnswer(answer.subarray(0, 8))).toBeNull();
    // Active Directory writes every length in the long form.
    expect(
      readStartTlsAnswer(
        Buffer.concat([
          Buffer.from([0x30, 0x84, 0, 0, 0, 0x0c]),
          answer.subarray(2),
        ]),
      ),
    ).toBe(0);
  });

  it.each([
    ["more data behind it", Buffer.concat([answer, Buffer.from([0x30])])],
    ["another message id", Buffer.from(answer).fill(2, 4, 5)],
    ["another kind of answer", Buffer.from(answer).fill(0x61, 5, 6)],
    ["something that is not LDAP", Buffer.from("HTTP/1.1 400 Bad Request")],
    ["a huge length", Buffer.from([0x30, 0x84, 0x7f, 0xff, 0xff, 0xff])],
    ["an endless length", Buffer.from([0x30, 0x80, 0, 0])],
  ])("refuses %s", (_label, data) => {
    expect(() => readStartTlsAnswer(data)).toThrow();
  });

  it("stops when the server says no", async () => {
    await serve(localhost);
    directory.behavior.startTlsCode = 52;
    await expect(
      bindOnce(config({ startTLS: true, tlsSkipVerify: true })),
    ).rejects.toMatchObject({
      stage: "tls",
      message: "StartTLS refused (code 52)",
    });
    expect(directory.binds).toEqual([]);
  });

  it("stops when data follows the answer in the clear", async () => {
    await serve(localhost);
    directory.behavior.startTlsExtra = answer;
    await expect(
      bindOnce(config({ startTLS: true, tlsCaCert: localhost.certificate })),
    ).rejects.toMatchObject({
      stage: "tls",
      message: "Data before TLS started",
    });
    expect(directory.binds).toEqual([]);
  });
});

describe("the connection", () => {
  it("is never opened a second time", async () => {
    await serve(null);
    const open = await openDirectory(config({}));
    await open.bind(SERVICE.dn, "svc");
    directory.behavior.dropOn = "search";
    const search = () =>
      open.search("dc=example,dc=com", { filter: "(uid=bob)", attributes: [] });
    await expect(search()).rejects.toMatchObject({ stage: "search" });
    directory.behavior.dropOn = undefined;
    await expect(search()).rejects.toMatchObject({ stage: "search" });
    expect(directory.connections).toBe(1);
    open.close();
  });

  it.each([
    ["", "x"],
    ["cn=a", ""],
  ])("refuses to bind as %j with the password %j", async (dn, password) => {
    await serve(null);
    const open = await openDirectory(config({}));
    await expect(open.bind(dn, password)).rejects.toMatchObject({
      stage: "bind",
      code: null,
    });
    expect(directory.binds).toEqual([]);
    open.close();
  });

  it("names a closed port as the connect stage", async () => {
    await serve(null);
    const settings = config({});
    await directory.close();
    await expect(openDirectory(settings)).rejects.toMatchObject({
      stage: "connect",
    });
  });

  it.each([
    { host: "", port: 389 },
    { host: "a", port: 99999 },
  ])("refuses %j", async (address) => {
    await serve(null);
    await expect(openDirectory(config(address))).rejects.toMatchObject({
      stage: "connect",
    });
  });

  it("gives up on a server that never answers", async () => {
    await serve(null);
    directory.behavior.silent = true;
    const open = await openDirectory(config({}), Date.now() + 200);
    await expect(open.bind(SERVICE.dn, "svc")).rejects.toMatchObject({
      stage: "bind",
      message: "Timed out",
    });
    await expect(
      openDirectory(config({ startTLS: true }), Date.now() + 200),
    ).rejects.toMatchObject({ stage: "tls", message: "Timed out" });
  });

  it("cuts off a server that sends too much", async () => {
    await serve(null);
    // The start of a message that says it is 16 MB long.
    directory.behavior.raw = Buffer.concat([
      Buffer.from([0x30, 0x83, 0xff, 0xff, 0xff]),
      Buffer.alloc(5 * 1024 * 1024),
    ]);
    const open = await openDirectory(config({}));
    await expect(open.bind(SERVICE.dn, "svc")).rejects.toMatchObject({
      message: "The server sent too much data",
    });
  });

  it("turns broken answers into errors", async () => {
    await serve(null);
    const framed = (body: Buffer) =>
      Buffer.concat([Buffer.from([0x30, body.length]), body]);
    const answers = [
      Buffer.from("HTTP/1.1 400 Bad Request\r\n\r\n"),
      Buffer.from([0x30, 0x05, 0x02, 0x01, 0x02, 0x61, 0x7f]),
      ...Array.from({ length: 40 }, () => randomBytes(64)),
      ...Array.from({ length: 40 }, () =>
        framed(
          Buffer.concat([Buffer.from([2, 1, 2, 0x61, 40]), randomBytes(40)]),
        ),
      ),
    ];
    for (const raw of answers) {
      directory.behavior.raw = raw;
      // On a busy machine the 100 ms can already end while connecting.
      const signIn = async () => {
        const open = await openDirectory(config({}), Date.now() + 100);
        await open.bind(SERVICE.dn, "svc").finally(() => open.close());
      };
      await expect(signIn()).rejects.toMatchObject({ name: "DirectoryError" });
    }
  });
});

describe("directoryAddress", () => {
  const base = {} as LdapConfig;

  it.each([
    [{ host: "ldap.example" }, { host: "ldap.example", port: 389 }],
    [
      { host: "ldap.example", useTLS: true },
      { host: "ldap.example", port: 636 },
    ],
    [
      { host: " ldaps://dc1.example/ ", port: 3269 },
      { host: "dc1.example", port: 3269 },
    ],
    [{ host: "[fd00::1]" }, { host: "fd00::1", port: 389 }],
  ])("reads %j", (settings, expected) => {
    expect(directoryAddress({ ...base, ...settings })).toEqual(expected);
  });
});

describe("directoryTlsOptions", () => {
  it("sends no server name for an address", () => {
    const options = directoryTlsOptions({ host: "10.0.0.5" } as LdapConfig);
    expect(options).toEqual({ host: "10.0.0.5", rejectUnauthorized: true });
    expect(net.isIP(String(options.host))).toBe(4);
  });
});
