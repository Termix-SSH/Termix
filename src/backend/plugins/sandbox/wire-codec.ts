/**
 * Encodes RPC messages for the desktop plugin channel. Core runs on
 * Electron's V8 and the plugin on the app's pinned Node, so v8.serialize
 * can't be used: a newer V8 writes a format an older one refuses. This keeps
 * what crosses today (plain data, buffers, dates, errors, maps, sets,
 * undefined, bigints, odd numbers) in a form any Node reads.
 *
 * Payload: 4 byte length of a JSON tree, the JSON, then each binary blob as a
 * 4 byte length and its bytes. Special values in the tree are objects with
 * the TAG key; binary data is referenced by blob index.
 */

const TAG = "\u0001";

type Tagged = Record<string, unknown>;

function tag(kind: string, value?: unknown): Tagged {
  return value === undefined ? { [TAG]: kind } : { [TAG]: kind, v: value };
}

const TYPED: Record<string, new (buffer: ArrayBuffer) => ArrayBufferView> = {
  Int8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
};

function encodeNumber(value: number): unknown {
  const odd = !Number.isFinite(value) || Object.is(value, -0);
  if (!odd) return value;
  return tag("n", value === 0 ? "-0" : String(value));
}

function encodeValue(value: unknown, blobs: Uint8Array[]): unknown {
  switch (typeof value) {
    case "undefined":
      return tag("u");
    case "string":
    case "boolean":
      return value;
    case "number":
      return encodeNumber(value);
    case "bigint":
      return tag("i", value.toString());
    case "function":
    case "symbol":
      // v8.serialize refuses these; the RPC layer turns functions into ids
      // before a message gets here.
      throw new TypeError(`Cannot send a ${typeof value}`);
  }
  if (value === null) return null;
  const object = value as object;
  if (Array.isArray(object)) return object.map((v) => encodeValue(v, blobs));
  return (
    encodeBinary(object, blobs) ??
    encodeBuiltIn(object, blobs) ??
    encodeFields(object, blobs)
  );
}

function encodeBinary(object: object, blobs: Uint8Array[]): Tagged | null {
  if (object instanceof Uint8Array) {
    blobs.push(object);
    return tag(Buffer.isBuffer(object) ? "b" : "u8", blobs.length - 1);
  }
  if (ArrayBuffer.isView(object)) {
    const view = object as ArrayBufferView;
    blobs.push(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    const kind =
      object instanceof DataView ? "DataView" : object.constructor.name;
    return { [TAG]: "t", k: kind, v: blobs.length - 1 };
  }
  if (object instanceof ArrayBuffer) {
    blobs.push(new Uint8Array(object));
    return tag("ab", blobs.length - 1);
  }
  return null;
}

function encodeBuiltIn(object: object, blobs: Uint8Array[]): Tagged | null {
  if (object instanceof Date) return tag("d", object.getTime());
  if (object instanceof RegExp) return tag("r", [object.source, object.flags]);
  if (object instanceof Error) {
    return tag("e", {
      name: object.name,
      message: object.message,
      stack: object.stack,
      fields: encodeEach(object, blobs),
    });
  }
  if (object instanceof Map) {
    return tag(
      "m",
      [...object].map(([k, v]) => [
        encodeValue(k, blobs),
        encodeValue(v, blobs),
      ]),
    );
  }
  if (object instanceof Set) {
    return tag(
      "s",
      [...object].map((v) => encodeValue(v, blobs)),
    );
  }
  return null;
}

function encodeEach(object: object, blobs: Uint8Array[]): Tagged {
  const out: Tagged = {};
  for (const key of Object.keys(object)) {
    out[key] = encodeValue((object as Tagged)[key], blobs);
  }
  return out;
}

function encodeFields(object: object, blobs: Uint8Array[]): Tagged {
  const out = encodeEach(object, blobs);
  // An object that already uses the tag key is sent as entries.
  return Object.hasOwn(out, TAG) ? tag("o", Object.entries(out)) : out;
}

/** Copies fields over, never a prototype. */
function decodeInto<T extends object>(
  out: T,
  fields: Iterable<[string, unknown]>,
  blobs: Buffer[],
): T {
  for (const [key, field] of fields) {
    if (key === "__proto__") continue;
    (out as Tagged)[key] = decodeValue(field, blobs);
  }
  return out;
}

function decodeValue(value: unknown, blobs: Buffer[]): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => decodeValue(v, blobs));
  const object = value as Tagged;
  const kind = object[TAG];
  if (typeof kind !== "string") {
    return decodeInto({}, Object.entries(object), blobs);
  }
  switch (kind) {
    case "u":
      return undefined;
    case "n":
      return object.v === "-0" ? -0 : Number(object.v);
    case "i":
      return BigInt(String(object.v));
    case "b":
    case "u8":
    case "ab":
    case "t":
      return decodeBinary(kind, object, blobs);
    case "d":
      return new Date(Number(object.v));
    case "r": {
      const [source, flags] = object.v as [string, string];
      return new RegExp(source, flags);
    }
    case "e":
      return decodeError(object.v as WireErrorValue, blobs);
    case "m":
      return new Map(
        (object.v as [unknown, unknown][]).map(([k, v]) => [
          decodeValue(k, blobs),
          decodeValue(v, blobs),
        ]),
      );
    case "s":
      return new Set((object.v as unknown[]).map((v) => decodeValue(v, blobs)));
    case "o":
      return decodeInto({}, object.v as [string, unknown][], blobs);
    default:
      throw new Error("Bad message");
  }
}

/** A fresh copy, so what comes out is aligned and owns its memory. */
function decodeBinary(kind: string, object: Tagged, blobs: Buffer[]): unknown {
  const data = blobs[Number(object.v)];
  if (!data) throw new Error("Bad message");
  if (kind === "b") return Buffer.from(data);
  const copy = new Uint8Array(data);
  if (kind === "u8") return copy;
  if (kind === "ab") return copy.buffer;
  if (object.k === "DataView") return new DataView(copy.buffer);
  const name = String(object.k);
  return Object.hasOwn(TYPED, name) ? new TYPED[name](copy.buffer) : copy;
}

interface WireErrorValue {
  name: string;
  message: string;
  stack?: string;
  fields: Record<string, unknown>;
}

function decodeError(data: WireErrorValue, blobs: Buffer[]): Error {
  const error = new Error(String(data.message));
  error.name = String(data.name);
  if (data.stack !== undefined) error.stack = String(data.stack);
  return decodeInto(error, Object.entries(data.fields ?? {}), blobs);
}

export function encodePayload(message: unknown): Buffer {
  const blobs: Uint8Array[] = [];
  const json = Buffer.from(JSON.stringify(encodeValue(message, blobs)), "utf8");
  const parts: Uint8Array[] = [];
  const head = Buffer.alloc(4);
  head.writeUInt32BE(json.length, 0);
  parts.push(head, json);
  for (const blob of blobs) {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(blob.byteLength, 0);
    parts.push(size, blob);
  }
  return Buffer.concat(parts);
}

export function decodePayload(payload: Uint8Array): unknown {
  const data = Buffer.from(payload.buffer, payload.byteOffset, payload.length);
  if (data.length < 4) throw new Error("Bad message");
  const jsonLength = data.readUInt32BE(0);
  if (4 + jsonLength > data.length) throw new Error("Bad message");
  const tree = JSON.parse(data.subarray(4, 4 + jsonLength).toString("utf8"));
  const blobs: Buffer[] = [];
  let offset = 4 + jsonLength;
  while (offset < data.length) {
    if (offset + 4 > data.length) throw new Error("Bad message");
    const size = data.readUInt32BE(offset);
    offset += 4;
    if (offset + size > data.length) throw new Error("Bad message");
    blobs.push(data.subarray(offset, offset + size));
    offset += size;
  }
  return decodeValue(tree, blobs);
}
