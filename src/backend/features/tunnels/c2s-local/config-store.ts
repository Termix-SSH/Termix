import path from "node:path";
import { localAddress, remoteAddress, type C2STunnel } from "./addresses.js";
import { socketOf } from "../../../../types/tunnels/sockets.js";
import { checkLocalPortAvailable } from "./runtime.js";
import type { FeatureContext } from "../../types.js";
import { getErrorMessage } from "../../../utils/error-message.js";

type LocalFs = FeatureContext["desktop"]["local"]["fs"];

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * The desktop's own client tunnel list, kept next to the app's other settings.
 * Desktop only. The plugin process can't open files outside its own folder,
 * so core reads and writes this one through ctx.desktop.local.fs.
 */
export function createConfigStore(
  userDataDir: string,
  localFs: LocalFs,
  log: (message: string) => void = () => {},
) {
  const file = path.join(userDataDir, "c2s-tunnels.json");
  let writes: Promise<unknown> = Promise.resolve();

  async function read(): Promise<C2STunnel[]> {
    try {
      if (!(await localFs.exists([file])).length) return [];
      const { stream } = await localFs.openRead(file);
      const parsed = JSON.parse(await readAll(stream));
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      log(`Could not read ${file}: ${getErrorMessage(error)}`);
      return [];
    }
  }

  async function write(tunnels: C2STunnel[]): Promise<void> {
    const download = await localFs.openDownload({
      rootPath: userDataDir,
      destPath: file,
      transferId: `c2s-tunnels-${Date.now()}`,
      overwrite: true,
    });
    try {
      download.stream.end(Buffer.from(JSON.stringify(tunnels, null, 2)));
      await download.publish({ overwrite: true });
    } catch (error) {
      await download.abort().catch(() => {});
      throw error;
    }
  }

  /** Checks the list, then writes it. Returns the first problem found. */
  async function save(
    config: unknown,
    ownsListener: (bindHost: string, port: number) => boolean,
  ): Promise<{ success: true } | { success: false; error: string }> {
    if (!Array.isArray(config)) {
      return { success: false, error: "C2S tunnel config must be an array" };
    }
    const tunnels = config as C2STunnel[];
    const autoStartListeners = new Set<string>();
    const autoStartRemoteListeners = new Set<string>();
    for (const tunnel of tunnels) {
      if (!tunnel?.autoStart) continue;
      const mode = tunnel.mode || tunnel.tunnelType || "local";
      // Sockets are checked when the tunnel starts.
      if (socketOf(tunnel.listenSocket)) continue;
      if (mode === "remote") {
        const sourceHostId = Number(tunnel.sourceHostId);
        const sourcePort = Number(tunnel.sourcePort);
        const remote = remoteAddress(tunnel);
        if (
          !Number.isInteger(sourceHostId) ||
          sourceHostId < 1 ||
          !Number.isInteger(sourcePort) ||
          sourcePort < 1 ||
          sourcePort > 65535
        ) {
          return {
            success: false,
            error: "Invalid remote client tunnel endpoint or port",
          };
        }
        const key = `${sourceHostId}:${remote}:${sourcePort}`;
        if (autoStartRemoteListeners.has(key)) {
          return {
            success: false,
            error: `Another auto-start client tunnel already uses remote ${key}`,
          };
        }
        autoStartRemoteListeners.add(key);
        continue;
      }

      const key = `${localAddress(tunnel)}:${Number(tunnel.sourcePort)}`;
      if (autoStartListeners.has(key)) {
        return {
          success: false,
          error: `Another auto-start client tunnel already uses ${key}`,
        };
      }
      autoStartListeners.add(key);
    }
    for (const key of autoStartListeners) {
      const split = key.lastIndexOf(":");
      const bindHost = key.slice(0, split);
      const port = Number(key.slice(split + 1));
      const result = await checkLocalPortAvailable(bindHost, port);
      if (!result.available && !ownsListener(bindHost, port)) {
        return {
          success: false,
          error: `Cannot auto-start client tunnel on ${key}: ${result.error || "port is already in use"}`,
        };
      }
    }
    // One write at a time: two at once would race for the same file.
    const done = writes.then(() => write(tunnels));
    writes = done.catch(() => {});
    try {
      await done;
      return { success: true };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  }

  return { read, save, file };
}
