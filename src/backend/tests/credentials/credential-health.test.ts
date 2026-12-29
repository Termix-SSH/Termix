import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { findCredentialHealth } from "../../credentials/credential-health.js";
import { credentialBlock } from "../../credentials/change/eligible.js";
import { ageUpdate } from "../../database/repositories/credential-repository.js";
import {
  certificateFacts,
  isReminder,
  keyWarnings,
  parseStamp,
  reminderDue,
  reminderDueAt,
} from "../../../types/credential-health.js";

/** SSH wire format: a length, then the bytes. */
function field(value: string | Buffer): Buffer {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function uint64(value: bigint): Buffer {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
}

const line = (type: string, ...parts: Buffer[]) =>
  `${type} ${Buffer.concat([field(type), ...parts]).toString("base64")} x`;

const rsaKey = (bits: number) => {
  const modulus = Buffer.alloc(bits / 8 + 1, 0xff);
  modulus[0] = 0;
  return line("ssh-rsa", field(Buffer.from([1, 0, 1])), field(modulus));
};
const dsaKey = line("ssh-dss", field("p"), field("q"), field("g"), field("y"));

function certificate(validBefore: bigint, signedWith: string): string {
  const empty = field("");
  return line(
    "ssh-ed25519-cert-v01@openssh.com",
    field("nonce"),
    field("public key"),
    uint64(1n),
    Buffer.from([0, 0, 0, 1]),
    field("id"),
    empty,
    uint64(0n),
    uint64(validBefore),
    empty,
    empty,
    empty,
    field("ca key"),
    field(Buffer.concat([field(signedWith), field("signature")])),
  );
}

describe("key and certificate checks", () => {
  it("flags DSA and short RSA keys only", () => {
    expect(keyWarnings(dsaKey)).toEqual(["dsa"]);
    expect(keyWarnings(rsaKey(1024))).toEqual(["weak-rsa"]);
    expect(keyWarnings(rsaKey(2048))).toEqual([]);
    expect(keyWarnings("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5")).toEqual([]);
    expect(keyWarnings("not a key")).toEqual([]);
  });

  it("reads a certificate's end date and signature", () => {
    const old = certificate(1_600_000_000n, "ssh-rsa");
    expect(certificateFacts(old)).toEqual({
      endsAt: new Date(1_600_000_000_000),
      sha1: true,
    });
    expect(keyWarnings(null, old)).toEqual(["sha1-cert"]);
    const forever = certificate(0xffffffffffffffffn, "rsa-sha2-512");
    expect(certificateFacts(forever)).toEqual({ endsAt: null, sha1: false });
    expect(certificateFacts(rsaKey(2048))).toBeNull();
    expect(certificateFacts("garbage")).toBeNull();
  });
});

describe("reminders", () => {
  const changed = "2026-01-01 00:00:00";

  it("accepts day counts and real dates", () => {
    expect(["90", "180", "365", "2027-05-01"].every(isReminder)).toBe(true);
    expect(["30", "2027-02-30", "soon", "", null].some(isReminder)).toBe(false);
  });

  it("counts from the last change, or from creation when unknown", () => {
    expect(
      reminderDueAt({ secretChangedAt: changed, secretReminder: "90" }),
    ).toEqual(new Date("2026-04-01T00:00:00Z"));
    expect(reminderDueAt({ createdAt: changed, secretReminder: "90" })).toEqual(
      new Date("2026-04-01T00:00:00Z"),
    );
    expect(reminderDueAt({ secretReminder: "90" })).toBeNull();
    expect(reminderDueAt({ secretChangedAt: changed })).toBeNull();
  });

  it("is done with a date once the secret changed on or after it", () => {
    const due = { secretReminder: "2026-03-01", secretChangedAt: changed };
    expect(reminderDue(due, new Date("2026-03-02T00:00:00Z"))).toBe(true);
    expect(reminderDue(due, new Date("2026-02-01T00:00:00Z"))).toBe(false);
    expect(
      reminderDue({ ...due, secretChangedAt: "2026-03-05" }, new Date()),
    ).toBe(false);
  });

  it("reads database times as UTC", () => {
    expect(parseStamp("2026-01-01 12:00:00")?.toISOString()).toBe(
      "2026-01-01T12:00:00.000Z",
    );
    expect(parseStamp("2026-01-01 12:00:00+00")?.toISOString()).toBe(
      "2026-01-01T12:00:00.000Z",
    );
  });
});

describe("secret age stamping", () => {
  const current = { password: "a", key: null, secretReminder: null };

  it("stamps only a password or key that differs", () => {
    expect(ageUpdate(current, { name: "x", password: "a" })).toEqual({});
    expect(ageUpdate(current, { key: "" })).toEqual({});
    expect(ageUpdate(current, { password: "b" })).toEqual({
      secretChangedAt: expect.any(String),
      secretReminderSentAt: null,
    });
    expect(ageUpdate(current, { secretReminder: "90" })).toEqual({
      secretReminderSentAt: null,
    });
    expect(ageUpdate(null, { password: "b" })).toEqual({});
  });
});

describe("findCredentialHealth", () => {
  const dataKey = crypto.randomBytes(32);
  const credential = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    authType: "password",
    password: "hunter2",
    ...extra,
  });
  const typed = (password: string, extra: Record<string, unknown> = {}) => ({
    authType: "password",
    password,
    ...extra,
  });

  it("marks a password used on three of the person's hosts", () => {
    const hosts = [
      { credentialId: 1 },
      typed("hunter2"),
      typed("hunter2"),
      typed("other"),
    ];
    expect(findCredentialHealth([credential(1)], hosts, dataKey)).toEqual({
      "1": { warnings: ["reused"], reusedOn: 3 },
    });
    expect(
      findCredentialHealth([credential(1)], hosts.slice(0, 2), dataKey),
    ).toEqual({});
  });

  it("never calls an empty password weak or reused", () => {
    const empty = credential(1, { password: null });
    const hosts = [{ credentialId: 1 }, { credentialId: 1 }, typed("")];
    expect(findCredentialHealth([empty], hosts, dataKey)).toEqual({});
  });

  it("blocks changing a password that is not saved", () => {
    const saved = { authType: "password", username: "deploy", password: null };
    expect(
      credentialBlock(saved as Parameters<typeof credentialBlock>[0]),
    ).toBe("empty");
  });

  it("leaves out hosts and credentials that are someone else's", () => {
    const shared = { sharedSource: "owner" };
    const hosts = [
      typed("hunter2"),
      typed("hunter2"),
      typed("hunter2", shared),
    ];
    expect(findCredentialHealth([credential(1)], hosts, dataKey)).toEqual({});
    expect(
      findCredentialHealth(
        [credential(2, shared)],
        [typed("hunter2"), typed("hunter2"), typed("hunter2")],
        dataKey,
      ),
    ).toEqual({});
  });

  it("returns no password or hash", () => {
    const hosts = [1, 2, 3].map(() => typed("hunter2"));
    const out = JSON.stringify(
      findCredentialHealth([credential(1)], hosts, dataKey),
    );
    expect(out).not.toContain("hunter2");
    expect(out).not.toMatch(/[0-9a-f]{64}/);
  });

  it("does not compare secret manager references", () => {
    const reference = "op://vault/item/password";
    const hosts = [1, 2, 3].map(() => typed(reference));
    expect(
      findCredentialHealth(
        [credential(1, { password: reference })],
        hosts,
        dataKey,
      ),
    ).toEqual({});
  });

  it("reports a weak public key", () => {
    expect(
      findCredentialHealth(
        [credential(1, { authType: "key", password: null, publicKey: dsaKey })],
        [],
        dataKey,
      ),
    ).toEqual({ "1": { warnings: ["dsa"] } });
  });
});
