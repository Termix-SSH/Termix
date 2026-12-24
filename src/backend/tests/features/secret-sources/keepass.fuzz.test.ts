import assert from "node:assert";
import {
  KeepassError,
  readKeepassFile,
} from "../../../features/secret-sources/keepass/read-file.js";
import { fuzz, hostile } from "../../fuzz/harness.js";
import { KEY_FILE, kdbxFile, kdbxweb, MASTER } from "./keepass-fixture.js";

const samples = [
  await kdbxFile({ version: 4 }),
  await kdbxFile({ version: 3, keyFile: true }),
];

/**
 * A change can ask for minutes of key derivation, which the app allows up to a
 * limit and then stops with its own timer. Those are left out here.
 */
function costly(file: Buffer): boolean {
  try {
    const header = kdbxweb.KdbxHeader.read(
      new kdbxweb.BinaryStream(Uint8Array.from(file).buffer),
      new kdbxweb.KdbxContext({ kdbx: new kdbxweb.Kdbx() }),
    );
    const number = (key: string) => Number(header.kdfParameters?.get(key) ?? 0);
    const rounds = Math.max(header.keyEncryptionRounds ?? 0, number("R"));
    const kib = number("M") / 1024;
    return rounds > 20_000 || kib > 4096 || kib * number("I") > 16_384;
  } catch {
    return false;
  }
}

fuzz({
  name: "keepass-file",
  input: hostile(samples, {
    words: ["\x0b\x20\x00", "$UUID", "M\x08\x00\x00\x00", "\x00\x04\x00\x00"],
  }),
  runs: 150,
  limitMs: 10_000,
  run: async (file) => {
    if (costly(file)) return;
    for (const keyFile of ["", KEY_FILE]) {
      try {
        await readKeepassFile({ file, masterPassword: MASTER, keyFile });
      } catch (error) {
        assert.ok(error instanceof KeepassError, String(error));
      }
    }
  },
});
