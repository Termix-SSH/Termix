import fs from "node:fs";
import path from "node:path";

/** DATA_DIR/.env, where Termix keeps its keys and HTTPS settings. */
export function envFilePath(): string {
  return path.join(process.env.DATA_DIR || "./db/data", ".env");
}

/**
 * Empty when there is no file yet. Any other problem is thrown: going on
 * without the keys in it would lock the data.
 */
export function readEnvFile(): string {
  try {
    return fs.readFileSync(envFilePath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

/** The value of one line, or null without that line or with nothing in it. */
export function envFileValue(name: string): string | null {
  const line = readEnvFile().match(new RegExp(`^${name}=(.+)$`, "m"));
  return line?.[1].trim() || null;
}

/** Owner only. Not meaningful on Windows. */
export function restrictEnvFile(): void {
  if (process.platform === "win32") return;
  try {
    fs.chmodSync(envFilePath(), 0o600);
  } catch {
    // best effort, new files are already written with 0600
  }
}

/**
 * Sets lines in the file, all at once. New ones go under the heading. It does
 * not wait anywhere, so two writers can't drop each other's lines, and a stop
 * in the middle leaves the old file.
 */
export function updateEnvFile(
  values: Record<string, string>,
  heading: string,
): void {
  const target = envFilePath();
  const saved = readEnvFile();
  let content = saved || "# Termix Auto-generated Configuration\n";
  for (const [key, value] of Object.entries(values)) {
    const line = new RegExp(`^${key}=.*$`, "m");
    if (line.test(content)) {
      content = content.replace(line, () => `${key}=${value}`);
      continue;
    }
    if (!content.endsWith("\n")) content += "\n";
    if (!content.includes(`# ${heading}`)) content += `\n# ${heading}\n`;
    content += `${key}=${value}\n`;
  }
  if (content === saved) return;

  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600, flush: true });
    fs.renameSync(tmp, target);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    // A .env mounted on its own can't be replaced, only written to.
    if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error;
    fs.writeFileSync(target, content, { mode: 0o600 });
  }
  restrictEnvFile();
}
