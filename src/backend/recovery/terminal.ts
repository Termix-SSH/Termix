/** What the commands that work on the data folder itself share. */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Writable } from "node:stream";
import dotenv from "dotenv";

/** The settings file wins over the environment, like when the server starts. */
export function loadSettings(dataDir: string): void {
  const settings = path.join(dataDir, ".env");
  if (fs.existsSync(settings)) {
    dotenv.config({ path: settings, quiet: true, override: true });
  }
  process.env.DATA_DIR = dataDir;
}

export const readSecret = (file: string) =>
  fs.readFileSync(file, "utf8").replace(/\r?\n$/, "");

export async function closePool(db: unknown): Promise<void> {
  const { $client } = (db ?? {}) as { $client?: { end?(): Promise<void> } };
  await $client?.end?.();
}

/** Typed without showing it, or the first line of what is piped in. */
export async function ask(question: string): Promise<string> {
  const { stdin } = process;
  if (stdin.isTTY) process.stderr.write(question);
  const reader = readline.createInterface({
    input: stdin,
    output: new Writable({ write: (_chunk, _encoding, done) => done() }),
    terminal: stdin.isTTY,
  });
  try {
    return await new Promise((resolve) => {
      reader.once("line", resolve);
      reader.once("close", () => resolve(""));
    });
  } finally {
    reader.close();
    if (stdin.isTTY) process.stderr.write("\n");
  }
}

let shown = "";

export function showProgress(what: string, percent: number): void {
  if (!process.stderr.isTTY) return;
  const text = `${what} ${percent}%`;
  if (text === shown) return;
  shown = text;
  process.stderr.write(`\r${text}   `);
}

export function endProgress(): void {
  if (shown) process.stderr.write("\n");
  shown = "";
}
