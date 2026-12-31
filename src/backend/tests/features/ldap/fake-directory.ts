/**
 * A small LDAP server on a real socket: simple binds, searches with the
 * filters the feature sends, StartTLS and LDAPS. It answers from the parsed
 * filter, so escaping is checked by what reaches the wire.
 */

import net from "node:net";
import tls from "node:tls";
import {
  AndFilter,
  BerReader,
  BerWriter,
  EqualityFilter,
  ExtensibleFilter,
  FilterParser,
  OrFilter,
  PresenceFilter,
  type Filter,
} from "ldapts";

export interface FakeEntry {
  dn: string;
  password?: string;
  attrs: Record<string, string>;
  /** DNs or names of this group's members, by attribute. */
  members?: string[];
}

export interface FakeDirectory {
  port: number;
  entries: FakeEntry[];
  /** Every bind, in order. */
  binds: { dn: string; password: string; secure: boolean }[];
  /** Every search filter, as text. */
  filters: string[];
  bases: string[];
  connections: number;
  /** Changes how the server behaves. */
  behavior: {
    /** Result code of the StartTLS answer. */
    startTlsCode?: number;
    /** Sent in the clear right behind the StartTLS answer. */
    startTlsExtra?: Buffer;
    /** Result code for searches in this base. */
    failBase?: { base: string; code: number };
    /** Never answers anything. */
    silent?: boolean;
    /** Sent instead of any answer. */
    raw?: Buffer;
    /** Closes the connection on this kind of request. */
    dropOn?: "bind" | "search";
  };
  close(): Promise<void>;
}

const BIND = 0x60;
const SEARCH = 0x63;
const EXTENDED = 0x77;

function message(id: number, tag: number, body: (w: BerWriter) => void) {
  const writer = new BerWriter();
  writer.startSequence();
  writer.writeInt(id);
  writer.startSequence(tag);
  body(writer);
  writer.endSequence();
  writer.endSequence();
  return writer.buffer;
}

function result(id: number, tag: number, code: number) {
  return message(id, tag, (w) => {
    w.writeEnumeration(code);
    w.writeString("");
    // Some servers, like LLDAP, send no text with a refusal.
    w.writeString(code === 49 ? "" : code ? "refused by the fake server" : "");
  });
}

function matches(filter: Filter, entry: FakeEntry): boolean {
  if (filter instanceof AndFilter) {
    return filter.filters.every((part) => matches(part, entry));
  }
  if (filter instanceof OrFilter) {
    return filter.filters.some((part) => matches(part, entry));
  }
  const valuesOf = (attribute: string): string[] => {
    const key = attribute.toLowerCase();
    if (key === "member") return entry.members ?? [];
    return Object.entries(entry.attrs)
      .filter(([name]) => name.toLowerCase() === key)
      .map(([, value]) => value);
  };
  if (filter instanceof PresenceFilter) {
    return valuesOf(filter.attribute).length > 0;
  }
  if (filter instanceof EqualityFilter) {
    const wanted = String(filter.value).toLowerCase();
    return valuesOf(filter.attribute).some(
      (value) => value.toLowerCase() === wanted,
    );
  }
  if (filter instanceof ExtensibleFilter) {
    const wanted = String(filter.value).toLowerCase();
    return valuesOf(filter.matchType).some(
      (value) => value.toLowerCase() === wanted,
    );
  }
  return false;
}

/** ldapts only writes presence filters, it can't read them back. */
function readFilter(reader: BerReader): Filter {
  if (reader.peek() !== 0x87) return FilterParser.parse(reader);
  return new PresenceFilter({ attribute: reader.readString(0x87) ?? "" });
}

export async function startDirectory(
  options: {
    entries?: FakeEntry[];
    /** Key and certificate for LDAPS or StartTLS. */
    tls?: { key: string; cert: string };
    /** TLS from the first byte. */
    ldaps?: boolean;
  } = {},
): Promise<FakeDirectory> {
  const directory: FakeDirectory = {
    port: 0,
    entries: options.entries ?? [],
    binds: [],
    filters: [],
    bases: [],
    connections: 0,
    behavior: {},
    close: async () => {},
  };
  const sockets = new Set<net.Socket>();

  function serve(socket: net.Socket, secure: boolean) {
    let buffer = Buffer.alloc(0);
    socket.on("error", () => {});
    const onData = (chunk: Buffer) => {
      if (directory.behavior.silent) return;
      if (directory.behavior.raw) {
        socket.write(directory.behavior.raw);
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length > 0) {
        // Not LDAP, like a TLS hello on a plain port.
        if (buffer[0] !== 0x30) return void socket.destroy();
        const reader = new BerReader(buffer);
        if (reader.readSequence() === null) return;
        if (reader.remain < reader.length) return;
        const end = reader.offset + reader.length;
        handle(new BerReader(buffer.subarray(0, end)));
        buffer = buffer.subarray(end);
      }
    };
    socket.on("data", onData);

    function handle(reader: BerReader) {
      reader.readSequence();
      const id = reader.readInt()!;
      const op = reader.readSequence()!;
      if (op === BIND) {
        if (directory.behavior.dropOn === "bind") return socket.destroy();
        reader.readInt();
        const dn = reader.readString() ?? "";
        const password = reader.readString(0x80) ?? "";
        directory.binds.push({ dn, password, secure });
        const entry = directory.entries.find(
          (item) => item.dn.toLowerCase() === dn.toLowerCase(),
        );
        // Like many real servers, an empty password counts as anonymous.
        const ok = password === "" || entry?.password === password;
        socket.write(result(id, 0x61, ok ? 0 : 49));
        return;
      }
      if (op === SEARCH) {
        if (directory.behavior.dropOn === "search") return socket.destroy();
        const base = reader.readString() ?? "";
        reader.readEnumeration();
        reader.readEnumeration();
        const sizeLimit = reader.readInt() ?? 0;
        reader.readInt();
        reader.readBoolean();
        const filter = readFilter(reader);
        directory.filters.push(filter.toString());
        directory.bases.push(base);
        const { failBase } = directory.behavior;
        if (failBase && failBase.base === base) {
          socket.write(result(id, 0x65, failBase.code));
          return;
        }
        const found = directory.entries.filter(
          (entry) =>
            entry.dn.toLowerCase().endsWith(base.toLowerCase()) &&
            matches(filter, entry),
        );
        const cut = sizeLimit > 0 && found.length > sizeLimit;
        for (const entry of cut ? found.slice(0, sizeLimit) : found) {
          socket.write(
            message(id, 0x64, (w) => {
              w.writeString(entry.dn);
              w.startSequence();
              for (const [name, value] of Object.entries(entry.attrs)) {
                w.startSequence();
                w.writeString(name);
                w.startSequence(0x31);
                w.writeString(value);
                w.endSequence();
                w.endSequence();
              }
              w.endSequence();
            }),
          );
        }
        socket.write(result(id, 0x65, cut ? 4 : 0));
        return;
      }
      if (op === EXTENDED) {
        const code = directory.behavior.startTlsCode ?? (options.tls ? 0 : 2);
        const answer = result(id, 0x78, code);
        const extra = directory.behavior.startTlsExtra;
        socket.off("data", onData);
        socket.write(extra ? Buffer.concat([answer, extra]) : answer);
        if (code === 0 && options.tls) {
          const upgraded = new tls.TLSSocket(socket, {
            isServer: true,
            ...options.tls,
          });
          serve(upgraded, true);
        }
        return;
      }
      socket.end();
    }
  }

  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  };
  const server =
    options.ldaps && options.tls
      ? tls.createServer(options.tls, (socket) => serve(socket, true))
      : net.createServer((socket) => serve(socket, false));
  server.on("connection", (socket: net.Socket) => {
    directory.connections++;
    track(socket);
  });
  server.on("tlsClientError", () => {});
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  directory.port = (server.address() as net.AddressInfo).port;
  directory.close = async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return directory;
}
