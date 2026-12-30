import http from "node:http";
import { encodePath } from "../../../features/file-manager/remote-fs/webdav-client.js";

export interface DavFaults {
  /** Bytes a PUT may write before the disk is full. */
  room?: number;
  /** Bytes of an upload the server loses without saying so. */
  loses?: number;
  noCopy?: boolean;
  /** Refuses every PUT before it reads it. */
  readOnly?: boolean;
}

/**
 * A small WebDAV server over a Map. A PUT writes over the old file while it
 * still comes in, like most real ones.
 */
export function fakeDav(base: string, faults: DavFaults = {}) {
  const files = new Map<string, Buffer>();
  const dirs = new Set<string>(["/"]);
  const auth = `Basic ${Buffer.from("box:secret").toString("base64")}`;
  const local = (url: string) => {
    let path = decodeURIComponent(new URL(url, "http://x").pathname);
    if (!path.startsWith(base)) return null;
    path = path.slice(base.length) || "/";
    return path.length > 1 ? path.replace(/\/+$/, "") : path;
  };
  const href = (path: string, dir: boolean) =>
    `${base}${encodePath(path)}${dir && path !== "/" ? "/" : ""}`;
  const entry = (path: string) => {
    const dir = dirs.has(path);
    const size = files.get(path)?.length ?? 0;
    return (
      `<D:response><D:href>${href(path, dir)}</D:href><D:propstat><D:prop>` +
      `<D:resourcetype>${dir ? "<D:collection/>" : ""}</D:resourcetype>` +
      (dir ? "" : `<D:getcontentlength>${size}</D:getcontentlength>`) +
      "<D:getlastmodified>Fri, 20 Nov 2026 10:00:00 GMT</D:getlastmodified>" +
      "</D:prop></D:propstat></D:response>"
    );
  };
  const parent = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== auth) {
      res.writeHead(401).end();
      return;
    }
    const path = local(req.url ?? "/");
    if (path === null) {
      res.writeHead(404).end();
      return;
    }
    let full = false;
    if (req.method === "PUT") {
      if (faults.readOnly) return void res.writeHead(403).end();
      if (dirs.has(parent(path))) files.set(path, Buffer.alloc(0));
    }
    req.on("data", (chunk: Buffer) => {
      if (req.method !== "PUT" || full) return;
      const next = Buffer.concat([files.get(path)!, chunk]);
      full = next.length > (faults.room ?? Infinity);
      if (!full) files.set(path, next);
    });
    req.on("end", () => {
      switch (req.method) {
        case "PROPFIND": {
          if (!dirs.has(path) && !files.has(path)) {
            res.writeHead(404).end();
            return;
          }
          const list = [path];
          if (req.headers.depth === "1" && dirs.has(path)) {
            for (const p of [...dirs, ...files.keys()]) {
              if (p !== path && parent(p) === path) list.push(p);
            }
          }
          res.writeHead(207, { "Content-Type": "application/xml" });
          res.end(
            `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${list.map(entry).join("")}</D:multistatus>`,
          );
          return;
        }
        case "GET": {
          const data = files.get(path);
          if (!data) {
            res.writeHead(404).end();
            return;
          }
          const range = /bytes=(\d+)-(\d*)/.exec(
            String(req.headers.range ?? ""),
          );
          if (range && !path.endsWith(".norange")) {
            const end = range[2] ? Number(range[2]) + 1 : data.length;
            res.writeHead(206).end(data.subarray(Number(range[1]), end));
          } else res.writeHead(200).end(data);
          return;
        }
        case "PUT":
          if (!dirs.has(parent(path))) {
            res.writeHead(409).end();
            return;
          }
          if (faults.loses) {
            files.set(path, files.get(path)!.subarray(faults.loses));
          }
          res.writeHead(full ? 507 : 201).end();
          return;
        case "MKCOL":
          if (dirs.has(path)) {
            res.writeHead(405).end();
            return;
          }
          dirs.add(path);
          res.writeHead(201).end();
          return;
        case "DELETE":
          for (const p of [...dirs, ...files.keys()]) {
            if (p === path || p.startsWith(`${path}/`)) {
              dirs.delete(p);
              files.delete(p);
            }
          }
          res.writeHead(204).end();
          return;
        case "COPY": {
          const to = local(String(req.headers.destination));
          const data = files.get(path);
          if (faults.noCopy || !to || !data) return res.writeHead(405).end();
          files.set(to, data);
          return res.writeHead(201).end();
        }
        case "MOVE": {
          const to = local(String(req.headers.destination));
          const keep = req.headers.overwrite === "F";
          if (!to || dirs.has(to) || (keep && files.has(to))) {
            res.writeHead(412).end();
            return;
          }
          const data = files.get(path);
          if (data) {
            files.delete(path);
            files.set(to, data);
          }
          res.writeHead(201).end();
          return;
        }
        default:
          res.writeHead(405).end();
      }
    });
  });
  return { server, files, dirs };
}
