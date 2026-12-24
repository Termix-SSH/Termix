import { checkEntries, LIMITS, RemoteStopError } from "./limits.js";
import { SmbClient, type SmbEntry } from "./smb/client.js";
import {
  joinPath,
  type RemoteFs,
  type RemoteItem,
  type RemoteProtocol,
} from "./types.js";

interface SmbSettings {
  port: number;
  /** Empty shows every share as a folder. */
  share: string;
  domain: string;
}

const SHARE = /^[^\\/:*?"<>|\u0000-\u001f]{1,80}$/;

export function toItem(entry: SmbEntry, dir: string): RemoteItem {
  const { name, isDirectory, modified } = entry;
  return {
    name,
    type: isDirectory ? "directory" : "file",
    size: isDirectory ? undefined : entry.size,
    modified: modified ? modified.toISOString() : "",
    modifiedTimestamp: modified ? Math.floor(modified.getTime() / 1000) : 0,
    permissions: isDirectory
      ? "drwxr-xr-x"
      : entry.readOnly
        ? "-r--r--r--"
        : "-rw-r--r--",
    owner: "",
    group: "",
    path: joinPath(dir, name),
    executable: false,
  };
}

/** Where a path is: which share, and the path in it as SMB writes it. */
export function locate(
  path: string,
  share: string,
): { share: string; path: string } {
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === ".." || /[\\\0]/.test(part))) {
    throw new RemoteStopError("SMB does not allow this name");
  }
  return {
    share: share || (parts.shift() ?? ""),
    path: parts.join("\\"),
  };
}

function smbFs(client: SmbClient, fixedShare: string): RemoteFs {
  /** A path to something in a share, not a share or the list of them. */
  const inside = (path: string) => {
    const at = locate(path, fixedShare);
    if (!at.share || !at.path) {
      throw new RemoteStopError("Shares can only be changed on the server");
    }
    return at;
  };

  const removeTree = async (
    share: string,
    path: string,
    depth: number,
  ): Promise<void> => {
    if (depth > LIMITS.depth) {
      throw new RemoteStopError("The folders are nested too deep to delete");
    }
    for (const entry of await client.list(share, path)) {
      const child = `${path}\\${entry.name}`;
      // A link is deleted itself, never what it points at.
      if (entry.isDirectory && !entry.isLink) {
        await removeTree(share, child, depth + 1);
      } else await client.remove(share, child);
    }
    await client.remove(share, path);
  };

  return {
    get closed() {
      return client.closed;
    },
    close: () => client.close(),
    home: async () => "/",
    ping: () => client.ping(),
    list: async (dir) => {
      const { share, path } = locate(dir, fixedShare);
      if (!share) {
        const names = await client.shares();
        checkEntries(names.length);
        return names.map((name) =>
          toItem(
            {
              name,
              size: 0,
              modified: null,
              isDirectory: true,
              readOnly: false,
              isLink: false,
            },
            "/",
          ),
        );
      }
      return (
        (await client.list(share, path))
          // No server that means well sends a path as a name.
          .filter(({ name }) => !/[\\/\0]/.test(name))
          .map((entry) => toItem(entry, dir))
      );
    },
    downloadTo: async (sink, path, start) => {
      const at = inside(path);
      await client.download(at.share, at.path, sink, start);
    },
    readRange: async (path, start, length) => {
      const at = inside(path);
      return client.readRange(at.share, at.path, start, length);
    },
    size: async (path) => {
      const at = inside(path);
      return (await client.stat(at.share, at.path)).size;
    },
    uploadFrom: async (source, path) => {
      const at = inside(path);
      await client.upload(at.share, at.path, source);
    },
    mkdir: async (path) => {
      const at = inside(path);
      let current = "";
      for (const part of at.path.split("\\")) {
        current = current ? `${current}\\${part}` : part;
        await client.mkdir(at.share, current);
      }
    },
    remove: async (path, isDirectory) => {
      const at = inside(path);
      if (isDirectory) await removeTree(at.share, at.path, 0);
      else await client.remove(at.share, at.path);
    },
    rename: async (from, to) => {
      const source = inside(from);
      const target = inside(to);
      if (source.share.toLowerCase() !== target.share.toLowerCase()) {
        throw new RemoteStopError(
          "Files can't be moved between shares, copy them instead",
        );
      }
      await client.rename(source.share, source.path, target.path);
    },
  };
}

export const smbProtocol: RemoteProtocol<SmbSettings> = {
  id: "smb",
  label: "SMB",
  async readSettings(ctx, hostId) {
    const get = <T>(key: string) => ctx.settings.getHost<T>(hostId, key);
    const port = Number(await get<number>("smbPort"));
    return {
      port: port > 0 ? port : 445,
      share: String((await get<string>("smbShare")) ?? "").trim(),
      domain:
        String((await get<string>("smbDomain")) ?? "").trim() || "WORKGROUP",
    };
  },
  quickSettings(fields, port) {
    return {
      port: port ?? 445,
      share: String(fields.share ?? "").trim(),
      domain: String(fields.domain ?? "").trim() || "WORKGROUP",
    };
  },
  port: (settings) => settings.port,
  async open(login, settings) {
    const { share } = settings;
    if (share && !SHARE.test(share)) {
      throw new RemoteStopError("This is not a share name");
    }
    const client = await SmbClient.connect({
      host: login.host,
      port: settings.port,
      login: {
        domain: login.username ? settings.domain : "",
        username: login.username,
        password: login.password,
      },
    });
    try {
      // So a wrong share or login shows now and not at the first folder.
      if (share) await client.tree(share);
      else await client.shares();
    } catch (error) {
      client.close();
      throw error;
    }
    return smbFs(client, share);
  },
};
