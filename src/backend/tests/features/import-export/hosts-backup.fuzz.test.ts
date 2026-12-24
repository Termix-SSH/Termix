/** A hosts backup file: the export, sealed with a passphrase. */
import assert from "node:assert";
import {
  openBackup,
  sealBackup,
} from "../../../features/import-export/backup-crypto.js";
import { fuzz, hostile } from "../../fuzz/harness.js";

const phrase = "correct horse";
const sealed = sealBackup('[{"name":"web"}]', phrase);

fuzz({
  name: "hosts-backup",
  input: hostile([sealed], {
    words: ['"n":1048576', '"n":"', '"tag":""', '"iv":""', ":null", ":{}"],
  }),
  errors: ["BackupPassphraseError"],
  // Each one that gets far enough derives a key.
  runs: 60,
  run(input) {
    openBackup(input.toString("utf8"), phrase);
  },
});

fuzz({
  name: "hosts-backup-written",
  input: hostile(["[]", '{"a":"ü"}']),
  runs: 10,
  run(input) {
    const text = input.toString("utf8");
    assert.strictEqual(openBackup(sealBackup(text, phrase), phrase), text);
  },
});
