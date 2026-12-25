import { createHmac, randomBytes } from "crypto";
import ssh2 from "ssh2";
import { describe, expect, it } from "vitest";
import {
  knownHostsName,
  matchKnownHosts,
  parseKnownHosts,
  writeKnownHosts,
  MAX_KNOWN_HOSTS_BYTES,
} from "../../hosts/known-hosts-file.js";

function publicKey(type: "ed25519" | "rsa" | "ecdsa") {
  const options =
    type === "rsa" ? { bits: 2048 } : type === "ecdsa" ? { bits: 256 } : {};
  const [keyType, base64] = ssh2.utils
    .generateKeyPairSync(type, options)
    .public.split(" ");
  return {
    keyType,
    base64,
    keyHex: Buffer.from(base64, "base64").toString("hex"),
    line: `${keyType} ${base64}`,
  };
}

function hashed(name: string): string {
  const salt = randomBytes(20);
  const hash = createHmac("sha1", salt).update(name).digest("base64");
  return `|1|${salt.toString("base64")}|${hash}`;
}

const ed = publicKey("ed25519");
const rsa = publicKey("rsa");
const ecdsa = publicKey("ecdsa");

describe("known_hosts parsing", () => {
  it("reads plain names, ports, several names and comments", () => {
    const parsed = parseKnownHosts(
      [
        "# a comment",
        "",
        `web.example,10.0.0.1 ${ed.line} admin@laptop`,
        `[10.0.0.2]:2222 ${rsa.line}`,
        `[::1]:2200 ${ecdsa.line}`,
        `FE80::2 ${ed.line}\r`,
      ].join("\n"),
    );
    expect(parsed.skipped).toEqual([]);
    expect(parsed.entries.map((entry) => entry.names)).toEqual([
      [
        { host: "web.example", port: 22 },
        { host: "10.0.0.1", port: 22 },
      ],
      [{ host: "10.0.0.2", port: 2222 }],
      [{ host: "::1", port: 2200 }],
      [{ host: "fe80::2", port: 22 }],
    ]);
    expect(parsed.entries[1]).toMatchObject({
      keyType: "ssh-rsa",
      keyHex: rsa.keyHex,
    });
  });

  it("says what it skipped and why", () => {
    const parsed = parseKnownHosts(
      [
        `@cert-authority *.example.com ${ed.line}`,
        `@revoked * ${rsa.line}`,
        `*.example.com ${ed.line}`,
        `web sk-ssh-ed25519@openssh.com AAAA`,
        `web ssh-ed25519 notbase64`,
        `web ssh-rsa ${ed.base64}`,
        "web",
        `@other web ${ed.line}`,
        `|1|short|short ${ed.line}`,
        `[web]:99999 ${ed.line}`,
        `web ${ed.line}${" x".repeat(9000)}`,
      ].join("\n"),
    );
    expect(parsed.entries).toEqual([]);
    expect(parsed.skipped.map((item) => item.reason)).toEqual([
      "cert_authority",
      "revoked",
      "pattern",
      "unsupported_type",
      "bad_key",
      "bad_key",
      "invalid",
      "invalid",
      "invalid",
      "invalid",
      "too_long",
    ]);
    expect(parsed.revoked.has(rsa.keyHex)).toBe(true);
  });

  it("keeps the plain names on a line that also has a pattern", () => {
    const parsed = parseKnownHosts(`web,*.example.com,!bad ${ed.line}`);
    expect(parsed.entries[0].names).toEqual([{ host: "web", port: 22 }]);
  });

  it("stops at the entry and size limits", () => {
    const many = parseKnownHosts(`web ${ed.line}\n`.repeat(5001));
    expect(many.entries).toHaveLength(5000);
    expect(many.skipped).toEqual([{ line: 5001, reason: "too_many" }]);

    const huge = parseKnownHosts(
      `${"#".repeat(MAX_KNOWN_HOSTS_BYTES)}\nweb ${ed.line}`,
    );
    expect(huge.entries).toEqual([]);
  });

  it("never throws on random or mangled input", () => {
    const seed = `web,[a]:22 ${ed.line}\n${hashed("web")} ${rsa.line}\n@revoked x ${ecdsa.line}`;
    const alphabet = "| @#,[]:*?!\t\n\r\0AAAAab1=+/-ssh-ed25519é";
    for (let round = 0; round < 1500; round++) {
      let text = seed;
      for (let edit = 0; edit <= round % 7; edit++) {
        const at = Math.floor(Math.random() * text.length);
        const insert = alphabet[Math.floor(Math.random() * alphabet.length)];
        text =
          text.slice(0, at) +
          insert +
          text.slice(at + (round % 3 === 0 ? 9 : 1));
      }
      const parsed = parseKnownHosts(text);
      for (const entry of parsed.entries) {
        expect(entry.keyHex).toMatch(/^[0-9a-f]+$/);
      }
    }
    for (let round = 0; round < 200; round++) {
      parseKnownHosts(randomBytes(400).toString("latin1"));
      parseKnownHosts(`web ssh-ed25519 ${randomBytes(60).toString("base64")}`);
    }
  });
});

describe("matching saved hosts", () => {
  const targets = [
    { id: 1, address: "Web.Example", port: 22 },
    { id: 2, address: "10.0.0.2", port: 2222 },
    { id: 3, address: "10.0.0.2", port: 2222 },
    { id: 4, address: "[::1]", port: 22 },
  ];

  it("matches plain and hashed names by address and port", async () => {
    const parsed = parseKnownHosts(
      [
        `web.example ${ed.line}`,
        `${hashed("[10.0.0.2]:2222")} ${rsa.line}`,
        `${hashed("::1")} ${ecdsa.line}`,
        `10.0.0.2 ${ed.line}`,
        `${hashed("elsewhere")} ${ed.line}`,
      ].join("\n"),
    );
    const match = await matchKnownHosts(parsed.entries, targets);
    const keys = Object.fromEntries(
      [...match.byTarget].map(([id, entries]) => [
        id,
        entries.map((entry) => entry.keyType),
      ]),
    );
    expect(keys).toEqual({
      1: ["ssh-ed25519"],
      2: ["ssh-rsa"],
      3: ["ssh-rsa"],
      4: ["ecdsa-sha2-nistp256"],
    });
    expect(match.unmatched).toBe(2);
    expect(match.truncated).toBe(false);
  });
});

describe("known_hosts writing", () => {
  it("writes lines OpenSSH reads and that import back", async () => {
    const content = writeKnownHosts([
      { address: "Web.Example", port: 22, keyHex: ed.keyHex },
      { address: "10.0.0.2", port: 2222, keyHex: rsa.keyHex },
      { address: "10.0.0.2", port: 2222, keyHex: rsa.keyHex },
      { address: "old", port: 22, keyHex: "SHA256:abc" },
      { address: "bad name", port: 22, keyHex: ed.keyHex },
    ]);
    expect(content).toBe(
      `web.example ${ed.line}\n[10.0.0.2]:2222 ${rsa.line}\n`,
    );
    const parsed = parseKnownHosts(content);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.entries.map((entry) => entry.keyHex)).toEqual([
      ed.keyHex,
      rsa.keyHex,
    ]);
  });

  it("writes nothing for no keys and spells ports like OpenSSH", () => {
    expect(writeKnownHosts([])).toBe("");
    expect(knownHostsName("[::1]", 22)).toBe("::1");
    expect(knownHostsName("::1", 2200)).toBe("[::1]:2200");
  });
});
