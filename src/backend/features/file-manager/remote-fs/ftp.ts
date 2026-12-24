import { once } from "node:events";
import { Readable } from "node:stream";
import type { TLSSocket } from "node:tls";
import type { Client as FtpClient, FileInfo } from "basic-ftp";
import { parseLsDateToTimestamp } from "../utils.js";
import { collectFirst } from "./collect.js";
import { checkEntries, LIMITS, tooManyEntries } from "./limits.js";
import {
  joinPath,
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

/**
 * basic-ftp starts sending while the TLS handshake still runs, and an empty
 * file would then close the connection in the middle of it.
 */
async function* afterHandshake(client: FtpClient, source: Readable) {
  const socket = client.ftp.dataSocket as
    (TLSSocket & { secureConnecting?: boolean }) | undefined;
  if (socket?.secureConnecting) await once(socket, "secureConnect");
  yield* source;
}

function ftpFs(client: FtpClient, connect: () => Promise<FtpClient>): RemoteFs {
  return {
    get closed() {
      return client.closed;
    },
    close: () => client.close(),
    home: () => client.pwd(),
    ping: async () => {
      await client.pwd();
    },
    list: async (dir) => {
      let rows: FileInfo[];
      try {
        rows = await client.list(dir);
      } catch (error) {
        // basic-ftp's own words for a listing over maxListingBytes.
        if (/Maximum bytes exceeded/.test(String(error))) {
          throw tooManyEntries();
        }
        throw error;
      }
      checkEntries(rows.length);
      return rows
        .filter((i) => i.name !== "." && i.name !== "..")
        .map((i) => toItem(i, dir));
    },
    downloadTo: async (sink, path, start) => {
      await client.downloadTo(sink, path, start);
    },
    // Stopping a transfer closes its FTP connection, so a part of a file is
    // read over a connection of its own.
    readRange: async (path, start, length) => {
      const extra = await connect();
      const part = collectFirst(length);
      try {
        await extra.downloadTo(part.sink, path, start);
      } catch (error) {
        if (!part.full()) throw error;
      } finally {
        extra.close();
      }
      return part.bytes();
    },
    size: (path) => client.size(path),
    uploadFrom: async (source, path) => {
      await client.uploadFrom(
        client.ftp.hasTLS
          ? Readable.from(afterHandshake(client, source), { objectMode: false })
          : source,
        path,
      );
    },
    mkdir: async (path) => {
      const here = await client.pwd();
      try {
        await client.ensureDir(path);
      } finally {
        await client.cd(here);
      }
    },
    remove: async (path, isDirectory) => {
      if (isDirectory) await client.removeDir(path);
      else await client.remove(path);
    },
    rename: async (from, to) => {
      await client.rename(from, to);
    },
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
