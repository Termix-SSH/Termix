/**
 * The SSH files Termix reads and writes: private and public keys, known_hosts,
 * and the client config it exports.
 */
import assert from "node:assert";
import { createECDH, createPrivateKey, generateKeyPairSync } from "node:crypto";
import * as fc from "fast-check";
import ssh2 from "ssh2";
import { keyCostError } from "../../hosts/key-cost.js";
import {
  matchKnownHosts,
  parseKnownHosts,
  writeKnownHosts,
} from "../../hosts/known-hosts-file.js";
import { renderSshConfig } from "../../hosts/import/ssh-config-export.js";
import { parseSshConfig } from "../../hosts/import/ssh-config.js";
import { toOpenSshPrivateKey } from "../../hosts/openssh-key.js";
import {
  parsePublicKey,
  parseSSHKey,
  preparePrivateKeyForSSH2,
  validateKeyPair,
} from "../../hosts/ssh-key-utils.js";
import { fuzz, hostile } from "../fuzz/harness.js";

/** The same keys every run, so the quick run is the same every run. */
const secret = Buffer.alloc(32, 9);
const ed25519 = createPrivateKey({
  key: Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    secret,
  ]),
  format: "der",
  type: "pkcs8",
});
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(secret);
const point = ecdh.getPublicKey();
const ecdsa = createPrivateKey({
  key: {
    kty: "EC",
    crv: "P-256",
    d: secret.toString("base64url"),
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33).toString("base64url"),
  },
  format: "jwk",
});
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;

const phrase = "correct horse";
const publicLine = (key: typeof ed25519) => {
  const parsed = ssh2.utils.parseKey(toOpenSshPrivateKey(key));
  assert(!(parsed instanceof Error));
  const one = Array.isArray(parsed) ? parsed[0] : parsed;
  return `${one.type} ${one.getPublicSSH().toString("base64")}`;
};
const lines = (...all: string[]) => `${all.join("\n")}\n`;

fuzz({
  name: "ssh-private-key",
  input: hostile(
    [
      toOpenSshPrivateKey(ed25519),
      toOpenSshPrivateKey(ecdsa),
      toOpenSshPrivateKey(rsa),
      ecdsa.export({ type: "sec1", format: "pem" }),
      rsa.export({ type: "pkcs1", format: "pem" }),
      ed25519.export({ type: "pkcs8", format: "pem" }),
      ed25519.export({
        type: "pkcs8",
        format: "pem",
        cipher: "aes-256-cbc",
        passphrase: phrase,
      }),
      publicLine(ed25519),
      lines(
        "PuTTY-User-Key-File-2: ssh-rsa",
        "Encryption: none",
        "Comment: k",
        "Public-Lines: 1",
        "AAAAB3NzaC1yc2E=",
        "Private-Lines: 1",
        "AAAAAQE=",
        "Private-MAC: 00",
      ),
    ],
    {
      words: [
        "-----BEGIN OPENSSH PRIVATE KEY-----\n",
        "-----END OPENSSH PRIVATE KEY-----",
        "-----BEGIN ENCRYPTED PRIVATE KEY-----\n",
        "AAAA",
        "ssh-rsa ",
        "-cert-v01@openssh.com ",
        "sk-ssh-ed25519@openssh.com",
      ],
    },
  ),
  // Unlocking is slow on purpose, up to the limit key-cost.ts allows.
  limitMs: 15_000,
  async run(input) {
    const text = input.toString("utf8");
    keyCostError(input);
    parseSSHKey(text);
    parseSSHKey(text, phrase);
    parsePublicKey(text);
    validateKeyPair(text, publicLine(ed25519), phrase);
    try {
      const ready = preparePrivateKeyForSSH2(text, phrase);
      assert(Buffer.isBuffer(ready));
    } catch (error) {
      assert(error instanceof Error);
    }
  },
});

const blob = (key: typeof ed25519) => publicLine(key).split(" ");
const [edType, edBlob] = blob(ed25519);
const [ecType, ecBlob] = blob(ecdsa);

fuzz({
  name: "known-hosts",
  input: hostile(
    [
      lines(
        "# comment",
        `web.lan,10.0.0.1 ${edType} ${edBlob}`,
        `[db.lan]:2222 ${ecType} ${ecBlob} root@db`,
        `|1|MDEyMzQ1Njc4OTAxMjM0NTY3ODk=|MDEyMzQ1Njc4OTAxMjM0NTY3ODk= ${edType} ${edBlob}`,
        `@revoked * ${edType} ${edBlob}`,
        `@cert-authority *.lan ${edType} ${edBlob}`,
      ),
    ],
    {
      words: [
        "[",
        "]:",
        ",",
        "|1|",
        "@revoked ",
        "*",
        "65536",
        edType,
        edBlob,
        " ",
        "\n",
      ],
    },
  ),
  async run(input) {
    const { entries } = parseKnownHosts(input.toString("utf8"));
    const targets = entries.slice(0, 20).flatMap((entry, id) =>
      entry.names.map((name) => ({
        id,
        address: name.host,
        port: name.port,
      })),
    );
    await matchKnownHosts(entries, targets.slice(0, 50));

    // What it writes, it reads back the same. Brackets only mean a port there.
    const keys = entries.flatMap((entry) =>
      entry.names
        .filter((name) => !/[[\]]/.test(name.host))
        .map((name) => ({
          address: name.host,
          port: name.port,
          keyHex: entry.keyHex,
        })),
    );
    const written = parseKnownHosts(writeKnownHosts(keys.slice(0, 200)));
    assert.deepStrictEqual(written.skipped, []);
    const known = new Set(
      keys.map((key) => `${key.address} ${key.port} ${key.keyHex}`),
    );
    for (const entry of written.entries) {
      const [name] = entry.names;
      assert(known.has(`${name.host} ${name.port} ${entry.keyHex}`));
    }
  },
});

const unicode = fc.string({ unit: "grapheme", maxLength: 20 });
const address = fc.oneof(
  fc.domain(),
  fc.ipV4(),
  fc.ipV6(),
  fc.ipV6().map((ip) => `[${ip}]`),
  unicode,
);
const user = fc.oneof(
  fc.constantFrom("root", "CORP\\ada", "a b", "x@y", "u$", "${HOME}", '"'),
  unicode,
);
const row = fc.record({
  name: fc.oneof(unicode, fc.constantFrom("web", "Web", "con", "-", "*", "")),
  ip: address,
  username: user,
  folder: fc.oneof(unicode, fc.constant("a/b")),
  authType: fc.constantFrom("password", "key"),
  jumps: fc.array(fc.nat(7), { maxLength: 3 }),
});

fuzz({
  name: "ssh-config-export",
  input: fc
    .array(row, { minLength: 1, maxLength: 8 })
    .map((rows) => Buffer.from(JSON.stringify(rows))),
  run(input) {
    let rows: Record<string, unknown>[];
    try {
      rows = JSON.parse(input.toString("utf8"));
    } catch {
      return;
    }
    // A port of its own tells which host came from which row.
    const hosts = rows.map((one, index) => ({
      ...one,
      exportId: index,
      port: 1000 + index,
      jumpHosts: (one.jumps as number[])
        .filter((jump) => jump < rows.length && jump !== index)
        .map((hostId) => ({ hostId })),
    }));
    const { config, count } = renderSshConfig(hosts);
    const read = parseSshConfig(config);
    const declared = read.hosts.filter((host) => !host.implied);
    assert.strictEqual(declared.length, count, "a host got lost or made up");

    for (const host of declared) {
      const source = hosts[host.port! - 1000] as Record<string, unknown>;
      const ip = String(source.ip).replace(/^\[(.*)\]$/, "$1");
      assert.strictEqual(host.hostname, ip);
      if (host.user !== undefined) {
        assert.strictEqual(host.user, source.username);
      }
      for (const hop of host.hops) assert(read.hosts[hop]);
    }
  },
});
