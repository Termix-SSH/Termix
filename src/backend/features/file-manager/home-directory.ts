import { execChannel, getSessionSftp, type SSHSession } from "./session.js";

/** The SFTP login directory also respects custom homes and chroot roots. */
export async function resolveHomeDirectory(
  session: SSHSession,
): Promise<string> {
  try {
    const sftp = await getSessionSftp(session);
    return await new Promise<string>((resolve, reject) => {
      sftp.realpath(".", (error, path) => {
        if (error) reject(error);
        else if (!path) reject(new Error("Empty SFTP login directory"));
        else resolve(path);
      });
    });
  } catch {
    // Keep the existing shell-only file browser usable without SFTP.
    return new Promise<string>((resolve, reject) => {
      execChannel(session, "pwd -P", (error, stream) => {
        if (error) return reject(error);
        let output = "";
        stream.on("data", (chunk: Buffer) => {
          output += chunk.toString();
        });
        stream.on("error", reject);
        stream.on("close", (code: number) => {
          const path = output.replace(/(?<![\r\n])[\r\n]+$/, "");
          if (code !== 0 || !path.startsWith("/")) {
            reject(new Error("Could not resolve the remote login directory"));
          } else resolve(path);
        });
      });
    });
  }
}

const VAR = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;
const OTHER_HOME = /^~([A-Za-z_][\w.-]*)(?=\/|$)/;

/** The shell words a path needs: ~user and $VAR names, already checked. */
export function pathExpansionWords(raw: string): string[] {
  const words: string[] = [];
  const other = OTHER_HOME.exec(raw);
  if (other) words.push(`~${other[1]}`);
  for (const match of raw.matchAll(VAR)) {
    const word = `"$${match[1] ?? match[2]}"`;
    if (!words.includes(word)) words.push(word);
  }
  return words;
}

/** Puts the answers to pathExpansionWords back into the path. */
export function applyPathExpansion(
  raw: string,
  home: string | null,
  values: Map<string, string>,
): string {
  let path = raw;
  const other = OTHER_HOME.exec(path);
  if (other) {
    const value = values.get(`~${other[1]}`);
    if (value?.startsWith("/")) path = value + path.slice(other[0].length);
  } else if (home && (path === "~" || path.startsWith("~/"))) {
    path = home + path.slice(1);
  }
  return path.replace(VAR, (whole, braced, plain) => {
    const value = values.get(`"$${braced ?? plain}"`);
    return value === undefined ? whole : value;
  });
}
