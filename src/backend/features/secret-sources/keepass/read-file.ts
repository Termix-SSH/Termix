import { argon2d, argon2id } from "hash-wasm";
import * as kdbxwebModule from "kdbxweb";

/**
 * Reads a KeePass database (KDBX 3 or 4) down to its entries' text fields.
 * The file comes from an address a user typed, so what it may cost to open is
 * capped here before any of that work starts.
 */

type Kdbxweb = typeof kdbxwebModule;
// A CommonJS bundle: Node only gives it as the default export.
const kdbxweb =
  (kdbxwebModule as unknown as { default?: Kdbxweb }).default ?? kdbxwebModule;

export const MAX_UNPACKED_BYTES = 32 * 1024 * 1024;
export const MAX_ARGON2_KIB = 256 * 1024;
/** Memory times passes, which is what Argon2 time grows with. */
export const MAX_ARGON2_WORK_KIB = 16 * 1024 * 1024;
export const MAX_AES_ROUNDS = 200_000_000;

export interface KeepassInput {
  file: Uint8Array;
  masterPassword: string;
  /** Base64. */
  keyFile: string;
}

export interface KeepassEntry {
  id: string;
  /** The group names above it, without the root group. */
  path: string[];
  title: string;
  fields: Map<string, string>;
}

/** Why a file can't be opened, in words that are safe to show. */
export class KeepassError extends Error {}

const TOO_COSTLY =
  "The KeePass file asks for more work to open than Termix allows. Lower its key derivation settings";

kdbxweb.CryptoEngine.setArgon2Impl(
  async (password, salt, memory, iterations, length, parallelism, type, v) => {
    if (v !== 0x13) {
      throw new KeepassError("The KeePass file uses an old Argon2 version");
    }
    const hash =
      type === kdbxweb.CryptoEngine.Argon2TypeArgon2id ? argon2id : argon2d;
    const out = await hash({
      password: new Uint8Array(password),
      salt: new Uint8Array(salt),
      memorySize: memory,
      iterations,
      hashLength: length,
      parallelism,
      outputType: "binary",
    });
    return Uint8Array.from(out).buffer;
  },
);

function checkKeyDerivation(header: kdbxwebModule.KdbxHeader): void {
  const number = (key: string): number => {
    const value = header.kdfParameters?.get(key);
    if (value === undefined) return 0;
    try {
      return Number(value);
    } catch {
      return Infinity;
    }
  };
  const memory = number("M") / 1024;
  const rounds = Math.max(header.keyEncryptionRounds ?? 0, number("R"));
  if (
    rounds > MAX_AES_ROUNDS ||
    memory > MAX_ARGON2_KIB ||
    memory * number("I") > MAX_ARGON2_WORK_KIB
  ) {
    throw new KeepassError(TOO_COSTLY);
  }
}

/** The size gzip data says it unpacks to, which the library trusts. */
function unpackedSize(data: ArrayBuffer): number {
  return data.byteLength < 4
    ? 0
    : new DataView(data).getUint32(data.byteLength - 4, true);
}

/** The steps of KdbxFormat this file adds its limits to. */
interface FormatSteps {
  kdbx: kdbxwebModule.Kdbx;
  load(data: ArrayBuffer): Promise<kdbxwebModule.Kdbx>;
  computeKeysV4(): Promise<unknown>;
  getMasterKeyV3(): Promise<ArrayBuffer>;
  decryptData(data: ArrayBuffer, key: ArrayBuffer): Promise<ArrayBuffer>;
  setProtectedValues(): Promise<void>;
}

const BaseFormat = kdbxweb.KdbxFormat as unknown as new (
  kdbx: kdbxwebModule.Kdbx,
) => FormatSteps;

interface XmlNode {
  parentNode: { removeChild(node: XmlNode): void } | null;
}
interface XmlDocument {
  getElementsByTagName(tag: string): ArrayLike<XmlNode>;
}

class LimitedFormat extends BaseFormat {
  override async computeKeysV4(): Promise<unknown> {
    checkKeyDerivation(this.kdbx.header);
    return super.computeKeysV4();
  }

  override async getMasterKeyV3(): Promise<ArrayBuffer> {
    checkKeyDerivation(this.kdbx.header);
    return super.getMasterKeyV3();
  }

  override async decryptData(
    data: ArrayBuffer,
    key: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    const plain = await super.decryptData(data, key);
    const { header } = this.kdbx;
    if (header.compression === kdbxweb.Consts.CompressionAlgorithm.GZip) {
      // Version 3 wraps the packed data in hashed blocks behind a marker.
      const packed =
        header.versionMajor === 3
          ? await kdbxweb.HashedBlockTransform.decrypt(
              plain.slice(header.streamStartBytes?.byteLength ?? 32),
            ).catch(() => null)
          : plain;
      // With a wrong password nothing unpacks. The library says so itself.
      if (packed && unpackedSize(packed) > MAX_UNPACKED_BYTES) {
        throw new KeepassError("The KeePass file is too large when unpacked");
      }
    }
    return plain;
  }

  override async setProtectedValues(): Promise<void> {
    await super.setProtectedValues();
    // Attachments and old versions are never read, and attachments can be
    // packed again. They go after the step above, which counts through them.
    const document = this.kdbx.xml as unknown as XmlDocument;
    for (const tag of ["Binary", "History"]) {
      for (const node of Array.from(document.getElementsByTagName(tag))) {
        node.parentNode?.removeChild(node);
      }
    }
  }
}

function openError(error: unknown): KeepassError {
  if (error instanceof KeepassError) return error;
  const { ErrorCodes } = kdbxweb.Consts;
  switch ((error as { code?: string } | null)?.code) {
    case ErrorCodes.InvalidKey:
      return new KeepassError(
        "The KeePass master password or key file is wrong",
      );
    case ErrorCodes.BadSignature:
      return new KeepassError("That file is not a KeePass database");
    default:
      return new KeepassError("The KeePass file could not be opened");
  }
}

function fieldText(value: kdbxwebModule.KdbxEntryField): string {
  return typeof value === "string" ? value : value.getText();
}

/** Every entry outside the recycle bin. */
function readEntries(db: kdbxwebModule.Kdbx): KeepassEntry[] {
  const entries: KeepassEntry[] = [];
  const bin = db.meta.recycleBinUuid?.id;
  const walk = (group: kdbxwebModule.KdbxGroup, path: string[]) => {
    if (bin && group.uuid.id === bin) return;
    for (const entry of group.entries) {
      const fields = new Map<string, string>();
      for (const [name, value] of entry.fields) {
        const text = fieldText(value);
        if (text) fields.set(name, text);
      }
      const title = fields.get("Title");
      if (title) entries.push({ id: entry.uuid.id, path, title, fields });
    }
    for (const child of group.groups) {
      // A reference can't name a group without a name.
      if (child.name) walk(child, [...path, child.name]);
    }
  };
  walk(db.getDefaultGroup(), []);
  return entries;
}

export async function readKeepassFile(
  input: KeepassInput,
): Promise<KeepassEntry[]> {
  try {
    const kdbx = new kdbxweb.Kdbx();
    kdbx.credentials = new kdbxweb.Credentials(
      input.masterPassword
        ? kdbxweb.ProtectedValue.fromString(input.masterPassword)
        : null,
      input.keyFile
        ? Uint8Array.from(Buffer.from(input.keyFile, "base64"))
        : null,
    );
    await kdbx.credentials.ready;
    await new LimitedFormat(kdbx).load(Uint8Array.from(input.file).buffer);
    return readEntries(kdbx);
  } catch (error) {
    throw openError(error);
  }
}
