/** Checks and reads for values of unknown shape: request bodies, stored JSON. */

type Values = Record<string, unknown>;

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isRecord(value: unknown): value is Values {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Only an object literal, so nothing with a class or its own behavior. */
export function isPlain(value: unknown): value is Values {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function asObject(value: unknown): Values {
  return isRecord(value) ? value : {};
}

/** An object, also when it was stored as JSON text. */
export function parseObject(value: unknown): Values | undefined {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  return isRecord(parsed) ? parsed : undefined;
}

/** A list, also when it was stored as JSON text. Empty when it is neither. */
export function parseArray(value: unknown): unknown[] {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(parsed) ? parsed : [];
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asPort(value: unknown): number | undefined {
  const port = typeof value === "string" ? Number(value) : value;
  return typeof port === "number" &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535
    ? port
    : undefined;
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** True and false, also as the 1 and 0 of older rows. */
export function asBool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return undefined;
}
