import type { Client as FtpClient, FileInfo } from "basic-ftp";
import { parseLsDateToTimestamp } from "../utils.js";
import { collectFirst } from "./collect.js";
import { FtpConnections } from "./ftp-connections.js";
import { removeFtpFolder } from "./ftp-remove.js";
import { uploadFtp } from "./ftp-upload.js";
import {
  checkEntries,
  LIMITS,
  RemoteTakenError,
  tooManyEntries,
} from "./limits.js";
import {
  joinPath,
  parentOf,
  type RemoteFs,
  type RemoteLogin,
  type RemoteItem,
  type RemoteProtocol,
} from "./types.js";

type FtpSecure = "none" | "explicit" | "implicit";

interface FtpSettings {
  port: number;
  secure: FtpSecure;
  allowSelfSigned: boolean;
  /** The typed name for the TLS check, when the dial address is an IP. */
  serverName?: string;
}

function permissionsOf(info: FileInfo): string {
  const p = info.permissions;
  if (!p) return info.isDirectory ? "drwxr-xr-x" : "-rw-r--r--";
  const bit = (n: number) =>
    `${n & 4 ? "r" : "-"}${n & 2 ? "w" : "-"}${n & 1 ? "x" : "-"}`;
  const kind = info.isDirectory ? "d" : info.isSymbolicLink ? "l" : "-";
  return `${kind}${bit(p.user)}${bit(p.group)}${bit(p.world)}`;
}

export function toItem(info: FileInfo, dir: string): RemoteItem {
  const type = info.isDirectory
    ? "directory"
    : info.isSymbolicLink
      ? "link"
      : "file";
  // Servers without MLSD (like vsftpd) only send the ls style date text.
  const mtime = info.modifiedAt
    ? Math.floor(info.modifiedAt.getTime() / 1000)
    : info.rawModifiedAt
      ? parseLsDateToTimestamp(info.rawModifiedAt)
      : 0;
  const permissions = permissionsOf(info);
  return {
    name: info.name,
    type,
    size: info.isDirectory ? undefined : info.size,
    modified: info.modifiedAt
      ? info.modifiedAt.toISOString()
      : (info.rawModifiedAt ?? ""),
    modifiedTimestamp: mtime,
    permissions,
    owner: info.user ?? "",
    group: info.group ?? "",
    linkTarget: info.link,
    path: joinPath(dir, info.name),
    executable: type === "file" && /x/.test(permissions),
  };
}

/**
 * basic-ftp fails a whole folder over one MLSD date that is not digits. The
 * facts end at the first space, so names are left alone. Lines are cut at "\n"
 * only, as basic-ftp does: a lone "\r" does not start one.
 */
export function withoutBadDates(listing: string): string {
  return listing
    .split("\n")
    .map((line) => {
      const end = line.indexOf(" ");
      if (end < 0) return line;
      const facts = line
        .slice(0, end)
        .split(";")
        .filter(
          (fact) =>
            !/^modify=/i.test(fact) || /^modify=\d{14}(\.\d+)?$/i.test(fact),
        );
      return facts.join(";") + line.slice(end);
    })
    .join("\n");
}

async function listFolder(client: FtpClient, dir: string): Promise<FileInfo[]> {
  try {
    return await client.list(dir);
  } catch (error) {
    // basic-ftp's own words for a listing over maxListingBytes.
    if (/Maximum bytes exceeded/.test(String(error))) throw tooManyEntries();
    throw error;
  }
}

/** Most servers rename right over a file, so the new name is looked up. */
async function renameFtp(
  client: FtpClient,
  from: string,
  to: string,
): Promise<void> {
  if (from === to) return;
  const name = to.slice(to.lastIndexOf("/") + 1);
  const rows = await listFolder(client, parentOf(to));
  if (rows.some((row) => row.name === name)) throw new RemoteTakenError();
  await client.rename(from, to);
}

function ftpFs(client: FtpClient, connect: () => Promise<FtpClient>): RemoteFs {
  const connections = new FtpConnections(client, connect);
  return {
    get closed() {
      return connections.closed;
    },
    close: () => connections.close(),
    home: () => connections.call((main) => main.pwd()),
    ping: async () => {
      await connections.call((main) => main.pwd());
    },
    list: async (dir) => {
      const rows = await connections.call((main) => listFolder(main, dir));
      checkEntries(rows.length);
      return rows
        .filter((i) => i.name !== "." && i.name !== "..")
        .map((i) => toItem(i, dir));
    },
    downloadTo: async (sink, path, start) => {
      await connections.transfer(async (extra) => {
        if (sink.destroyed) throw new Error("The download was stopped");
        await extra.downloadTo(sink, path, start);
      });
    },
    readRange: async (path, start, length) => {
      const part = collectFirst(length);
      try {
        await connections.transfer((extra) =>
          extra.downloadTo(part.sink, path, start),
        );
      } catch (error) {
        if (!part.full()) throw error;
      }
      return part.bytes();
    },
    size: (path) => connections.call((main) => main.size(path)),
    uploadFrom: (source, path, overwrite = true) =>
      uploadFtp(connections, connect, source, path, overwrite),
    mkdir: (path) =>
      connections.call(async (main) => {
        const here = await main.pwd();
        try {
          await main.ensureDir(path);
        } finally {
          await main.cd(here);
        }
      }),
    remove: (path, isDirectory) =>
      connections.call(async (main) => {
        if (isDirectory) await removeFtpFolder(main, path);
        else await main.remove(path);
      }),
    rename: (from, to) => connections.call((main) => renameFtp(main, from, to)),
  };
}

async function connectFtp(
  login: RemoteLogin,
  settings: FtpSettings,
): Promise<FtpClient> {
  const { Client } = await import("basic-ftp");
  const { parseList } = await import("basic-ftp/dist/parseList.js");
  const client = new Client(30_000, {
    allowSeparateTransferHost: false,
    maxListingBytes: LIMITS.listingBytes,
  });
  client.parseList = (listing) => parseList(withoutBadDates(listing));
  try {
    await client.access({
      host: login.host,
      port: settings.port,
      user: login.username || "anonymous",
      password: login.username ? login.password : "anonymous@",
      secure:
        settings.secure === "none"
          ? false
          : settings.secure === "implicit"
            ? "implicit"
            : true,
      secureOptions:
        settings.secure === "none"
          ? undefined
          : {
              rejectUnauthorized: !settings.allowSelfSigned,
              ...(settings.serverName
                ? { servername: settings.serverName }
                : {}),
            },
    });
  } catch (error) {
    client.close();
    throw error;
  }
  return client;
}

export const ftpProtocol: RemoteProtocol<FtpSettings> = {
  id: "ftp",
  label: "FTP",
  async readSettings(ctx, hostId) {
    const port = await ctx.settings.getHost<number>(hostId, "ftpPort");
    const secure = await ctx.settings.getHost<string>(hostId, "ftpSecure");
    const self = await ctx.settings.getHost<boolean>(
      hostId,
      "ftpAllowSelfSigned",
    );
    return {
      port: Number(port) > 0 ? Number(port) : 21,
      secure: secure === "explicit" || secure === "implicit" ? secure : "none",
      allowSelfSigned: self === true,
    };
  },
  quickSettings(fields, port, serverName) {
    const secure = fields.secure;
    return {
      port: port ?? 21,
      secure: secure === "explicit" || secure === "implicit" ? secure : "none",
      allowSelfSigned: fields.allowSelfSigned === "true",
      serverName,
    };
  },
  port: (settings) => settings.port,
  async open(login, settings) {
    const connect = () => connectFtp(login, settings);
    return ftpFs(await connect(), connect);
  },
};
