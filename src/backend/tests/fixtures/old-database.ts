import fs from "node:fs";
import { gunzipSync } from "node:zlib";

/**
 * Small databases real releases made, with made up hosts, logins, shares and
 * plugin data. The Lab's golden seeder filled them. The keys in keys.json
 * were made for these files and open nothing else.
 */
export type OldVersion = "2.9.1" | "26.10.0" | "26.11.3" | "26.12.2";

const file = (name: string) =>
  fs.readFileSync(new URL(`./upgrade/${name}`, import.meta.url));

/** The plain SQLite file. */
export const oldDatabase = (version: OldVersion): Buffer =>
  gunzipSync(file(`${version}.sqlite.gz`));

export const oldEncryptionKey = (version: OldVersion): string =>
  JSON.parse(file("keys.json").toString("utf8"))[version];
