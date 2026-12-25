import * as kdbxwebModule from "kdbxweb";
// Sets the key derivation kdbxweb uses to save a version 4 file.
import "../../../features/secret-sources/keepass/read-file.js";

const kdbxweb =
  (kdbxwebModule as unknown as { default?: typeof kdbxwebModule }).default ??
  kdbxwebModule;

export const MASTER = "master!";
export const KEY_FILE = Buffer.from("any file can be a key").toString("base64");

export interface KdbxOptions {
  version?: 3 | 4;
  keyFile?: boolean;
  /** Changes the file before it is saved. */
  change?: (db: kdbxwebModule.Kdbx) => void | Promise<void>;
}

/**
 * Servers/web%2F1 with four fields, Servers/Old/db, a note at the top, an
 * entry without a title and one in the recycle bin.
 */
export async function kdbxFile(options: KdbxOptions = {}): Promise<Buffer> {
  const { version = 4, keyFile = false, change } = options;
  const db = kdbxweb.Kdbx.create(
    new kdbxweb.Credentials(
      kdbxweb.ProtectedValue.fromString(MASTER),
      keyFile ? Uint8Array.from(Buffer.from(KEY_FILE, "base64")) : null,
    ),
    "Passwords",
  );
  db.setVersion(version);
  if (version === 3) db.header.keyEncryptionRounds = 1000;
  else {
    db.header.kdfParameters!.set(
      "M",
      kdbxweb.VarDictionary.ValueType.UInt64,
      kdbxweb.Int64.from(1024 * 1024),
    );
  }
  const root = db.getDefaultGroup();
  const add = (
    group: kdbxwebModule.KdbxGroup,
    fields: Record<string, string>,
  ) => {
    const entry = db.createEntry(group);
    for (const [name, value] of Object.entries(fields)) {
      entry.fields.set(
        name,
        name === "Password" ? kdbxweb.ProtectedValue.fromString(value) : value,
      );
    }
    return entry;
  };
  const servers = db.createGroup(root, "Servers");
  add(servers, {
    Title: "web/1",
    UserName: "root",
    Password: "s3cret-value",
    Api: "key-123",
    Notes: "",
  });
  add(db.createGroup(servers, "Old"), { Title: "db", Password: "old-pw" });
  add(root, { Title: "note", Notes: "hello" });
  add(root, { UserName: "no title" });
  db.remove(add(servers, { Title: "gone", Password: "binned" }));
  await change?.(db);
  return Buffer.from(await db.save());
}

export { kdbxweb };
