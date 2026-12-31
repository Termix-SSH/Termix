// Key strength, certificate end dates and secret age, shared by the server and
// the Credentials page.

export type CredentialWarning = "dsa" | "weak-rsa" | "sha1-cert" | "reused";

/** A password in use on this many of a person's own hosts counts as reused. */
export const REUSED_ON_HOSTS = 3;

/** Reminder choices in days. Anything else is a date, as YYYY-MM-DD. */
export const REMINDER_DAYS = ["90", "180", "365"] as const;

export const REMINDER_REPEAT_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Reads the length prefixed fields of an SSH key or certificate. */
function reader(line: string) {
  const [, body = ""] = line.trim().split(/\s+/);
  const binary = atob(body);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  const string = (): Uint8Array => {
    const length = view.getUint32(at);
    at += 4;
    if (at + length > bytes.length) throw new Error("Truncated");
    const out = bytes.subarray(at, at + length);
    at += length;
    return out;
  };
  return {
    string,
    text: () => new TextDecoder().decode(string()),
    uint64: () => {
      const value = view.getBigUint64(at);
      at += 8;
      return value;
    },
    skip: (length: number) => {
      at += length;
    },
  };
}

function bitLength(number: Uint8Array): number {
  let first = 0;
  while (first < number.length && number[first] === 0) first++;
  if (first === number.length) return 0;
  return (number.length - first - 1) * 8 + (32 - Math.clz32(number[first]));
}

/** How many fields the public key takes inside a certificate. */
function certKeyFields(type: string): number {
  if (type.startsWith("ssh-ed25519")) return 1;
  if (type.startsWith("ssh-rsa")) return 2;
  if (type.startsWith("rsa-sha2-")) return 2;
  if (type.startsWith("ecdsa-sha2-")) return 2;
  if (type.startsWith("ssh-dss")) return 4;
  if (type.startsWith("sk-ssh-ed25519")) return 2;
  if (type.startsWith("sk-ecdsa-sha2-")) return 3;
  throw new Error("Unknown certificate type");
}

export interface CertificateFacts {
  /** Null when it was valid from the start of time. */
  startsAt: Date | null;
  /** Null when the certificate never ends. */
  endsAt: Date | null;
  /** The CA signed it with SHA-1, which current servers refuse. */
  sha1: boolean;
}

/** All ones means forever, and so does anything past what a Date holds. */
function certificateTime(seconds: bigint | number): Date | null {
  const ms = Number(seconds) * 1000;
  return ms <= 8_640_000_000_000_000 ? new Date(ms) : null;
}

export function certificateFacts(
  certificate: string | null | undefined,
): CertificateFacts | null {
  if (!certificate?.trim()) return null;
  try {
    const read = reader(certificate);
    const type = read.text();
    if (!type.includes("-cert-")) return null;
    read.string(); // nonce
    for (let i = certKeyFields(type); i > 0; i--) read.string();
    read.uint64(); // serial
    read.skip(4); // user or host
    read.string(); // key id
    read.string(); // principals
    const after = read.uint64();
    const before = read.uint64();
    read.string(); // critical options
    read.string(); // extensions
    read.string(); // reserved
    read.string(); // CA key
    const signature = read.string();
    const length = new DataView(
      signature.buffer,
      signature.byteOffset,
    ).getUint32(0);
    const algorithm = new TextDecoder().decode(
      signature.subarray(4, 4 + length),
    );
    return {
      startsAt: after > 0 ? certificateTime(after) : null,
      endsAt: certificateTime(before),
      sha1: algorithm === "ssh-rsa" || algorithm === "ssh-dss",
    };
  } catch {
    return null;
  }
}

/** What is weak about a key, read from its public half. */
export function keyWarnings(
  publicKey: string | null | undefined,
  certificate?: string | null,
): CredentialWarning[] {
  const warnings: CredentialWarning[] = [];
  if (publicKey?.trim()) {
    try {
      const read = reader(publicKey);
      const type = read.text();
      if (type.startsWith("ssh-dss")) warnings.push("dsa");
      if (type === "ssh-rsa") {
        read.string(); // exponent
        const bits = bitLength(read.string());
        if (bits > 0 && bits < 2048) warnings.push("weak-rsa");
      }
    } catch {
      // Not an OpenSSH public key, so there is nothing to say about it.
    }
  }
  if (certificateFacts(certificate)?.sha1) warnings.push("sha1-cert");
  return warnings;
}

/** Reads the times the databases write, which are UTC when they say nothing. */
export function parseStamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  let text = value.trim().replace(" ", "T");
  if (text.includes("T") && /[+-]\d\d$/.test(text)) text += ":00";
  if (!/(Z|[+-]\d\d:?\d\d)$/i.test(text) && text.includes("T")) text += "Z";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isReminder(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if ((REMINDER_DAYS as readonly string[]).includes(value)) return true;
  return (
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    parseStamp(value)?.toISOString().slice(0, 10) === value
  );
}

export interface SecretAge {
  secretChangedAt?: string | null;
  secretReminder?: string | null;
  createdAt?: string | null;
}

/**
 * When the reminder for a secret falls due, or null when there is none. With
 * no known change the count starts when the credential was made. A date is
 * done with once the secret was changed on or after it.
 */
export function reminderDueAt(secret: SecretAge): Date | null {
  const reminder = secret.secretReminder;
  if (!isReminder(reminder)) return null;
  const changed = parseStamp(secret.secretChangedAt);
  if ((REMINDER_DAYS as readonly string[]).includes(reminder)) {
    const since = changed ?? parseStamp(secret.createdAt);
    return since ? new Date(since.getTime() + Number(reminder) * DAY_MS) : null;
  }
  const date = parseStamp(reminder)!;
  return changed && changed >= date ? null : date;
}

export function reminderDue(secret: SecretAge, now = new Date()): boolean {
  const due = reminderDueAt(secret);
  return !!due && due <= now;
}

/** What the server finds in one person's own credentials. */
export type CredentialHealth = Record<
  string,
  { warnings: CredentialWarning[]; reusedOn?: number }
>;
