import { collectFirst } from "./collect.js";
import { RemoteTakenError } from "./limits.js";
import {
  joinPath,
  parentOf,
  type RemoteFs,
  type RemoteItem,
  type RemoteProtocol,
} from "./types.js";
import { trimEnd } from "../trim.js";
import {
  createDavClient,
  davError,
  type DavClient,
  type DavEntry,
  type WebdavSettings,
} from "./webdav-client.js";
import { MultistatusReader } from "./webdav-listing.js";
import { uploadDav } from "./webdav-upload.js";

export function cleanBase(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text || text === "/") return "";
  const withSlash = text.startsWith("/") ? text : `/${text}`;
  return trimEnd(withSlash);
}

function toItem(entry: DavEntry): RemoteItem {
  const name = entry.path.split("/").pop() || entry.path;
  return {
    name,
    type: entry.isDirectory ? "directory" : "file",
    size: entry.size,
    modified: entry.modified ? entry.modified.toISOString() : "",
    modifiedTimestamp: entry.modified
      ? Math.floor(entry.modified.getTime() / 1000)
      : 0,
    permissions: entry.isDirectory ? "drwxr-xr-x" : "-rw-r--r--",
    owner: "",
    group: "",
    path: entry.path,
    executable: false,
  };
}

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop>' +
  "<d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>";

function webdavFs(client: DavClient, basePath: string): RemoteFs {
  const propfind = async (path: string, depth: "0" | "1") => {
    const reader = new MultistatusReader(basePath);
    const res = await client.request("PROPFIND", path, {
      headers: {
        Depth: depth,
        "Content-Type": "application/xml; charset=utf-8",
      },
      body: PROPFIND_BODY,
      onText: (text) => reader.feed(text),
    });
    if (res.status !== 207) throw davError(res.status, `read ${path}`);
    return reader.entries;
  };

  const look = async (path: string): Promise<DavEntry | null> => {
    try {
      return (await propfind(path, "0"))[0] ?? null;
    } catch (error) {
      if ((error as { status?: number }).status === 404) return null;
      throw error;
    }
  };

  const mkdirOne = async (path: string) => {
    const res = await client.request("MKCOL", path);
    // 405 means it is already there.
    if (res.status !== 201 && res.status !== 405) {
      throw davError(res.status, `create ${path}`);
    }
  };

  return {
    get closed() {
      return client.closed;
    },
    close: () => client.close(),
    home: async () => "/",
    ping: async () => {
      await propfind("/", "0");
    },
    list: async (dir) => {
      const self = dir.length > 1 ? trimEnd(dir) : "/";
      return (await propfind(self.endsWith("/") ? self : `${self}/`, "1"))
        .filter((entry) => entry.path !== self)
        .map(toItem);
    },
    downloadTo: async (sink, path, start) => {
      const res = await client.request("GET", path, {
        headers: start > 0 ? { Range: `bytes=${start}-` } : {},
        sink,
        skip: start,
      });
      if (res.status < 200 || res.status >= 300) {
        throw davError(res.status, `read ${path}`);
      }
    },
    readRange: async (path, start, length) => {
      const part = collectFirst(length);
      try {
        const res = await client.request("GET", path, {
          headers: { Range: `bytes=${start}-${start + length - 1}` },
          sink: part.sink,
          skip: start,
        });
        // 416: the file is shorter than start.
        if (res.status !== 416 && (res.status < 200 || res.status >= 300)) {
          throw davError(res.status, `read ${path}`);
        }
      } catch (error) {
        if (!part.full()) throw error;
      }
      return part.bytes();
    },
    size: async (path) => (await propfind(path, "0"))[0]?.size ?? 0,
    uploadFrom: (source, path, overwrite = true) =>
      uploadDav(
        {
          client,
          look,
          replacesSafely: /(^|\/)remote\.php(\/|$)/.test(basePath),
        },
        source,
        path,
        overwrite,
      ),
    mkdir: async (path) => {
      const parts = path.split("/").filter(Boolean);
      let current = "";
      for (const part of parts) {
        current = joinPath(current || "/", part);
        await mkdirOne(`${current}/`);
      }
    },
    remove: async (path, isDirectory) => {
      const res = await client.request(
        "DELETE",
        isDirectory ? `${path}/` : path,
      );
      if (res.status < 200 || res.status >= 300) {
        throw davError(res.status, `delete ${path}`);
      }
    },
    rename: async (from, to) => {
      const move = (source: string, target: string) =>
        client.request("MOVE", source, {
          headers: { Destination: client.url(target), Overwrite: "F" },
        });
      let res = await move(from, to);
      // Servers redirect a folder without its trailing slash.
      if (res.status === 301 || res.status === 308) {
        res = await move(`${from}/`, `${to}/`);
      }
      if (res.status === 412) throw new RemoteTakenError();
      if (res.status !== 201 && res.status !== 204) {
        throw davError(res.status, `move ${from} to ${parentOf(to)}`);
      }
    },
  };
}

export const webdavProtocol: RemoteProtocol<WebdavSettings> = {
  id: "webdav",
  label: "WebDAV",
  async readSettings(ctx, hostId) {
    const get = <T>(key: string) => ctx.settings.getHost<T>(hostId, key);
    const secure = (await get<boolean>("webdavHttps")) !== false;
    const port = Number(await get<number>("webdavPort"));
    return {
      https: secure,
      port: port > 0 ? port : secure ? 443 : 80,
      basePath: cleanBase(await get<string>("webdavPath")),
      allowSelfSigned: (await get<boolean>("webdavAllowSelfSigned")) === true,
    };
  },
  quickSettings(fields, port, serverName) {
    const secure = fields.https !== "false";
    return {
      https: secure,
      port: port ?? (secure ? 443 : 80),
      basePath: cleanBase(fields.path),
      allowSelfSigned: fields.allowSelfSigned === "true",
      serverName,
    };
  },
  port: (settings) => settings.port,
  async open(login, settings) {
    const client = createDavClient(
      login.host,
      login.username,
      login.password,
      settings,
    );
    const fs = webdavFs(client, settings.basePath);
    try {
      await fs.ping();
    } catch (error) {
      client.close();
      throw error;
    }
    return fs;
  },
};
