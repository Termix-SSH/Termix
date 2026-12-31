import { chmod, lstat, mkdir, unlink } from "node:fs/promises";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { isSocketPath } from "../../../../types/tunnels/sockets.js";

/**
 * Sockets this computer listens on for its own client tunnels. Desktop app
 * only: they live in one folder that only its user can open.
 */
export function socketFolder(): string {
  return path.join(homedir(), ".termix", "sockets");
}

const NOT_ON_WINDOWS = "Unix sockets on this computer need Linux or macOS";

export function assertSocketsSupported(
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === "win32") throw new Error(NOT_ON_WINDOWS);
}

/** A name or a path, resolved and kept inside the folder. */
export function listenSocketPath(
  value: string,
  folder: string = socketFolder(),
): string {
  assertSocketsSupported();
  const full = path.resolve(folder, value);
  if (!full.startsWith(folder + path.sep)) {
    throw new Error(`A local socket must be inside ${folder}`);
  }
  // macOS holds less than Linux, and a longer path is cut off silently.
  const limit = process.platform === "darwin" ? 103 : 107;
  if (!isSocketPath(full) || Buffer.byteLength(full) > limit) {
    throw new Error("The local socket path is too long or not valid");
  }
  return full;
}

/** Whether something answers on a socket. */
function answers(file: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ path: file });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

/**
 * Makes the folder and clears a socket left behind by a run that ended
 * without closing it. Anything else at the path is left alone.
 */
export async function prepareListenSocket(file: string): Promise<void> {
  const parent = path.dirname(file);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  await chmod(parent, 0o700);
  let found;
  try {
    found = await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (!found.isSocket()) {
    throw new Error(`${file} exists and is not a socket`);
  }
  if (await answers(file)) throw new Error(`${file} is already in use`);
  await unlink(file);
}

/** Only this user may connect. */
export async function lockListenSocket(file: string): Promise<void> {
  await chmod(file, 0o600);
}
