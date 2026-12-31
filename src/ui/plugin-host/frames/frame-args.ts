import { isWireFn } from "@/plugin-frame/protocol";

/**
 * Host fields that change all the time and would make every answer new, which
 * boots every plugin's frame again. Answers are not redone when these change.
 */
const LIVE_HOST_FIELDS = new Set([
  "cpu",
  "ram",
  "lastAccess",
  "status",
  "online",
  "childHosts",
  "sortOrder",
]);

/**
 * An answer key with each host cut down to its id, so a host whose fields
 * changed finds its last answer. Null when the key holds no host.
 */
export function hostSlot(key: string): string | null {
  try {
    const args = JSON.parse(key) as unknown;
    if (!Array.isArray(args)) return null;
    let found = false;
    const slot = args.map((arg) => {
      if (arg && typeof arg === "object" && "id" in arg && "ip" in arg) {
        found = true;
        return { host: String((arg as { id: unknown }).id) };
      }
      return arg;
    });
    return found ? JSON.stringify(slot) : null;
  } catch {
    return null;
  }
}

export function stableKey(args: unknown[]): string {
  try {
    return JSON.stringify(args, function (this: unknown, key, value) {
      if (typeof value === "function") return undefined;
      const holder = this as Record<string, unknown>;
      if (LIVE_HOST_FIELDS.has(key) && "id" in holder && "ip" in holder) {
        return undefined;
      }
      return value;
    });
  } catch {
    return String(Math.random());
  }
}

/** Same registration, apart from the function reference ids. */
export function sameShape(a: unknown, b: unknown): boolean {
  try {
    const shape = (value: unknown) =>
      JSON.stringify(value, (_key, item) =>
        isWireFn(item) ? "\u0000fn" : item,
      );
    return shape(a) === shape(b);
  } catch {
    return false;
  }
}

/** Swaps each function reference for its path, so it survives a new frame. */
export function markFunctions(value: unknown, path: string[] = []): unknown {
  if (value === null || typeof value !== "object") return value;
  if (isWireFn(value)) return { $fn: JSON.stringify(path) };
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      markFunctions(item, [...path, String(index)]),
    );
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = markFunctions(item, [...path, key]);
  }
  return out;
}

export function atPath(value: unknown, path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
