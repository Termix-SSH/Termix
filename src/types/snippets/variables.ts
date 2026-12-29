/**
 * $HOST, $USER, $PORT, $NAME, $INPUT_n, {{host.field.x}} and {{SECRET}} in a command. The one copy: the
 * frontend, the backend and other plugins (fleets, through the
 * "snippets.variables" registry entry and action) all use this.
 */

import { customFieldValue } from "../custom-fields.js";
import { quoteFieldValue } from "./field-quote.js";

interface SnippetInput {
  key: string;
  label: string;
}

export interface SnippetHostContext {
  /** The saved host, to tell one marked "Be careful". */
  id?: number | string | null;
  ip?: string;
  username?: string;
  port?: number | string;
  name?: string;
  /** The host's custom fields, as stored or parsed. */
  customFields?: unknown;
}

const INPUT_PATTERN =
  /\$\{INPUT_(\d+)(?::([^}$]+))?\}|\$INPUT_(\d+)(?![a-zA-Z0-9_])/g;

export function extractSnippetInputs(content: string): SnippetInput[] {
  const seen = new Map<string, SnippetInput>();
  let match: RegExpExecArray | null;
  INPUT_PATTERN.lastIndex = 0;
  while ((match = INPUT_PATTERN.exec(content)) !== null) {
    const digits = match[1] ?? match[3];
    const key = `INPUT_${digits}`;
    if (!seen.has(key)) {
      seen.set(key, { key, label: match[2]?.trim() || `Input ${digits}` });
    }
  }
  return Array.from(seen.values());
}

export function hasSnippetInputs(content: string): boolean {
  INPUT_PATTERN.lastIndex = 0;
  return INPUT_PATTERN.test(content);
}

const SECRET_PATTERN = /\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}/g;

/** Names of the saved secrets a command uses, as {{NAME}}. */
export function extractSecretNames(content: string): string[] {
  const names = new Set<string>();
  for (const match of content.matchAll(SECRET_PATTERN)) names.add(match[1]);
  return Array.from(names);
}

/** A valid secret name, the part inside {{ }}. */
export function isSecretName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name);
}

// $HOSTNAME or $USERPROFILE are left alone, and values are never
// re-scanned, so a value holding "$INPUT_1" or "$&" stays literal.
const HOST_VAR_PATTERN =
  /\$\{(HOST|USER|PORT|NAME)\}|\$(HOST|USER|PORT|NAME)(?![a-zA-Z0-9_])/;
// {{host.field.rack}}, a custom field of the host by name.
const FIELD_PATTERN = /\{\{host\.field\.([^{}\r\n]{1,80})\}\}/;
const RESOLVE_PATTERN = new RegExp(
  `${HOST_VAR_PATTERN.source}|${INPUT_PATTERN.source}|${FIELD_PATTERN.source}|${SECRET_PATTERN.source}`,
  "g",
);

export function resolveSnippetContent(
  content: string,
  host: SnippetHostContext | null,
  inputValues: Record<string, string> = {},
  secrets: Record<string, string> = {},
): string {
  const vars: Record<string, string | undefined> = {
    HOST: host?.ip,
    USER: host?.username,
    PORT: host?.port !== undefined ? String(host.port) : undefined,
    NAME: host?.name,
  };
  // Built left to right: how a custom field is quoted depends on everything
  // before it.
  let out = "";
  let done = 0;
  for (const match of content.matchAll(RESOLVE_PATTERN)) {
    const [
      fullMatch,
      braceVar,
      plainVar,
      braceDigits,
      ,
      plainDigits,
      fieldName,
      secretName,
    ] = match;
    out += content.slice(done, match.index);
    done = match.index + fullMatch.length;

    let replacement: string | null | undefined;
    if (secretName) {
      replacement = Object.hasOwn(secrets, secretName)
        ? secrets[secretName]
        : undefined;
    } else if (fieldName) {
      const value = customFieldValue(host?.customFields, fieldName);
      replacement =
        value === undefined ? undefined : quoteFieldValue(out, value);
    } else if (braceVar ?? plainVar) {
      replacement = vars[braceVar ?? plainVar];
    } else {
      const key = `INPUT_${braceDigits ?? plainDigits}`;
      replacement = Object.hasOwn(inputValues, key)
        ? inputValues[key]
        : undefined;
    }
    out += replacement ?? fullMatch;
  }
  return out + content.slice(done);
}
