/** Checks and cleans the directory settings an admin sends. */

import { X509Certificate } from "node:crypto";
import { directoryAddress } from "./connection.js";
import { anyUserFilter, DEFAULT_GROUP_FILTER, fillFilter } from "./filters.js";
import type { LdapConfig } from "./types.js";

/** Settings that are not usable as they are, with a text for the admin. */
export class ConfigError extends Error {}

const TEXT_FIELDS = [
  "host",
  "bindDN",
  "bindPassword",
  "userSearchBase",
  "userSearchFilter",
  "usernameAttribute",
  "groupSearchBase",
  "groupFilter",
  "adminGroup",
  "defaultRoles",
  "roleMap",
  "allowedUsers",
  "tlsCaCert",
] as const;
const FLAG_FIELDS = ["useTLS", "startTLS", "tlsSkipVerify"] as const;
const LONG_FIELDS = new Set(["roleMap", "allowedUsers", "tlsCaCert"]);

const REQUIRED_FIELDS = [
  "host",
  "port",
  "bindDN",
  "bindPassword",
  "userSearchBase",
  "userSearchFilter",
  "usernameAttribute",
] as const;

/** Where the bind password would go. A change means typing it again. */
const TARGET_FIELDS = ["useTLS", "startTLS", "tlsSkipVerify"] as const;

function cleaned(input: Record<string, unknown>): Partial<LdapConfig> {
  const out: Record<string, unknown> = {};
  for (const field of TEXT_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") {
      throw new ConfigError(`${field} must be text`);
    }
    if (value.length > (LONG_FIELDS.has(field) ? 100_000 : 4_000)) {
      throw new ConfigError(`${field} is too long`);
    }
    out[field] = field === "bindPassword" ? value : value.trim();
  }
  for (const field of FLAG_FIELDS) {
    if (input[field] !== undefined) out[field] = input[field] === true;
  }
  if (input.port !== undefined) out.port = Number(input.port);
  return out as Partial<LdapConfig>;
}

function sameTarget(a: LdapConfig, b: LdapConfig): boolean {
  const from = directoryAddress(a);
  const to = directoryAddress(b);
  return (
    from.host.toLowerCase() === to.host.toLowerCase() &&
    from.port === to.port &&
    TARGET_FIELDS.every((field) => !!a[field] === !!b[field]) &&
    (a.tlsCaCert ?? "") === (b.tlsCaCert ?? "")
  );
}

async function checkFilter(field: string, filter: string) {
  const { FilterParser } = await import("ldapts");
  try {
    FilterParser.parseString(filter);
  } catch {
    throw new ConfigError(`${field} is not a valid LDAP filter`);
  }
}

/**
 * The stored settings with an admin's changes on top, ready to save or test.
 * An empty bind password keeps the stored one, but only while it still goes
 * to the same server with the same checks.
 */
export async function mergeConfig(
  stored: LdapConfig | null,
  input: unknown,
): Promise<LdapConfig> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ConfigError("config must be an object");
  }
  const changes = cleaned(input as Record<string, unknown>);
  if (!changes.bindPassword) delete changes.bindPassword;
  const merged = { ...(stored ?? {}), ...changes } as LdapConfig;
  if (merged.useTLS) merged.startTLS = false;

  if (stored?.bindPassword && !changes.bindPassword) {
    if (!sameTarget(stored, merged)) {
      throw new ConfigError(
        "Type the bind password again to use it with another server or other security settings",
      );
    }
  }

  const missing = REQUIRED_FIELDS.filter((field) => !merged[field]);
  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required LDAP fields: ${missing.join(", ")}`,
    );
  }
  if (
    !Number.isInteger(merged.port) ||
    merged.port < 1 ||
    merged.port > 65535
  ) {
    throw new ConfigError("port must be between 1 and 65535");
  }
  if (!merged.userSearchFilter.includes("{{username}}")) {
    throw new ConfigError("userSearchFilter must contain {{username}}");
  }
  await checkFilter("userSearchFilter", anyUserFilter(merged.userSearchFilter));
  await checkFilter(
    "groupFilter",
    fillFilter(merged.groupFilter || DEFAULT_GROUP_FILTER, {
      dn: "cn=test",
      username: "test",
    }),
  );
  if ((merged.adminGroup || merged.roleMap) && !merged.groupSearchBase) {
    throw new ConfigError(
      "groupSearchBase is needed for an admin group or a role map",
    );
  }
  if (merged.tlsCaCert && merged.tlsCaCert !== stored?.tlsCaCert) {
    try {
      new X509Certificate(merged.tlsCaCert);
    } catch {
      throw new ConfigError("tlsCaCert is not a PEM certificate");
    }
  }
  return merged;
}
