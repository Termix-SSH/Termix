/**
 * What a host template stores. Every way in (saving one, sync) goes through
 * cleanSetup, which copies only the fields named here, so a password, a key or
 * a secret plugin field can't end up in the stored row.
 */

import {
  CORE_NAMESPACE,
  parseDefaultOverrides,
} from "../../../types/host-defaults.js";
import {
  MAX_HOST_TEMPLATE_BYTES,
  type MissingTemplateLink,
} from "../../../types/host-templates.js";
import { parseCustomFields } from "../../../types/custom-fields.js";
import { loadedPlugins } from "../../plugins/loaded.js";
import { declaredFields } from "../../plugins/settings.js";
import { isRecord } from "../../utils/values.js";
import { findHostProtocol, plainFieldKeys } from "../protocol-auth/registry.js";
import { parseSshOptions } from "../ssh-options.js";

export type TemplateSetup = Record<string, unknown>;

/** Fields copied as they are. */
const PLAIN_FIELDS = [
  "connectionType",
  "port",
  "sshPort",
  "enableSsh",
  "username",
  "folder",
  "tags",
  "pin",
  "careful",
  "color",
  "icon",
  "notes",
  "authType",
  "shareSshAuth",
  "overrideCredentialUsername",
  "forceKeyboardInteractive",
  "useSocks5",
  "socks5Host",
  "socks5Port",
  "socks5Username",
  "statusCheckEnabled",
  "statusCheckInterval",
  "connectionOrigin",
  "localOnly",
] as const;

/** Links to another row, by local id. Null when that row is gone. */
const LINK_FIELDS = ["credentialId", "parentHostId"] as const;

const items = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const isObjectLike = (value: unknown) =>
  typeof value === "object" && value !== null;

const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(
    keys.flatMap((key) => (from[key] === undefined ? [] : [[key, from[key]]])),
  );

function cleanProtocolLogin(id: string, login: Record<string, unknown>) {
  const declared = findHostProtocol(id);
  return {
    ...pick(login, ["authType", "credentialId", "username"]),
    fields:
      declared && isRecord(login.fields)
        ? pick(login.fields, plainFieldKeys(declared))
        : {},
  };
}

/** A copy without the keys a JSON field declares as secret, at any depth. */
function withoutKeys(value: unknown, secret: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((v) => withoutKeys(v, secret));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !secret.has(key))
      .map(([key, own]) => [key, withoutKeys(own, secret)]),
  );
}

function cleanPluginSettings(raw: Record<string, unknown>) {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [pluginId, values] of Object.entries(raw)) {
    if (!isRecord(values)) continue;
    const manifest = loadedPlugins().get(pluginId)?.manifest;
    if (!manifest) {
      // Nothing says which fields are secret. A desktop keeps what its server
      // already checked, so it can send it back.
      if (process.env.ELECTRON_EMBEDDED === "true") out[pluginId] = values;
      continue;
    }
    const own: Record<string, unknown> = {};
    for (const field of declaredFields(manifest, "host")) {
      const value = values[field.key];
      if (field.type === "secret" || value === undefined || value === null) {
        continue;
      }
      own[field.key] = field.secretKeys?.length
        ? withoutKeys(value, new Set(field.secretKeys))
        : value;
    }
    if (Object.keys(own).length > 0) out[pluginId] = own;
  }
  return out;
}

/** The parts of a host body a template keeps, or null when it is not one. */
export function cleanSetup(raw: unknown): TemplateSetup | null {
  if (!isRecord(raw)) return null;
  const out: TemplateSetup = pick(raw, [...PLAIN_FIELDS, ...LINK_FIELDS]);
  for (const [key, value] of Object.entries(out)) {
    if (key === "tags" ? !Array.isArray(value) : isObjectLike(value)) {
      delete out[key];
    }
  }
  if (raw.customFields !== undefined) {
    out.customFields = parseCustomFields(raw.customFields);
  }
  if (raw.sshOptions !== undefined) {
    out.sshOptions = parseSshOptions(raw.sshOptions);
  }
  if (Array.isArray(raw.jumpHosts)) {
    out.jumpHosts = items(raw.jumpHosts).map(({ hostId }) => ({
      hostId: hostId ?? null,
    }));
  }
  if (Array.isArray(raw.socks5ProxyChain)) {
    out.socks5ProxyChain = items(raw.socks5ProxyChain).map((node) =>
      pick(node, ["host", "port", "type", "username"]),
    );
  }
  if (Array.isArray(raw.portKnockSequence)) {
    out.portKnockSequence = items(raw.portKnockSequence).map((step) =>
      pick(step, ["port", "protocol", "delay"]),
    );
  }
  if (isRecord(raw.protocolAuth)) {
    out.protocolAuth = Object.fromEntries(
      Object.entries(raw.protocolAuth).flatMap(([id, login]) =>
        isRecord(login) ? [[id, cleanProtocolLogin(id, login)]] : [],
      ),
    );
  }
  if (isRecord(raw.pluginSettings)) {
    out.pluginSettings = cleanPluginSettings(raw.pluginSettings);
  }
  out.defaultOverrides = parseDefaultOverrides(raw.defaultOverrides) ?? {
    [CORE_NAMESPACE]: [],
  };
  return out;
}

/** The setup as stored, or null when it is more than a template may hold. */
export function encodeSetup(setup: TemplateSetup): string | null {
  const text = JSON.stringify(setup);
  return Buffer.byteLength(text) <= MAX_HOST_TEMPLATE_BYTES ? text : null;
}

export function decodeSetup(stored: unknown): TemplateSetup {
  try {
    const parsed: unknown = JSON.parse(String(stored));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

type LinkTarget = "sshCredentials" | "hosts";
type MapLink = (target: LinkTarget, link: unknown) => Promise<unknown>;

/** Rewrites every link in a setup. A link that is already null stays null. */
export async function mapSetupLinks(
  setup: TemplateSetup,
  map: MapLink,
): Promise<TemplateSetup> {
  const mapped = async (target: LinkTarget, link: unknown) =>
    link === null || link === undefined ? null : map(target, link);
  const out = { ...setup };
  if (out.credentialId !== undefined) {
    out.credentialId = await mapped("sshCredentials", out.credentialId);
  }
  if (out.parentHostId !== undefined) {
    out.parentHostId = await mapped("hosts", out.parentHostId);
  }
  if (out.jumpHosts !== undefined) {
    out.jumpHosts = await Promise.all(
      items(out.jumpHosts).map(async ({ hostId }) => ({
        hostId: await mapped("hosts", hostId),
      })),
    );
  }
  if (isRecord(out.protocolAuth)) {
    const logins: Record<string, unknown> = {};
    for (const [id, login] of Object.entries(out.protocolAuth)) {
      if (!isRecord(login)) continue;
      logins[id] = {
        ...login,
        credentialId: await mapped("sshCredentials", login.credentialId),
      };
    }
    out.protocolAuth = logins;
  }
  return out;
}

/**
 * The setup without the links that are null, and which kinds those were. A
 * login whose credential is gone asks for a password, as a host whose
 * credential was deleted does.
 */
export function dropMissingLinks(setup: TemplateSetup): {
  setup: TemplateSetup;
  missing: MissingTemplateLink[];
} {
  const missing = new Set<MissingTemplateLink>();
  const out = { ...setup };
  if (out.authType === "credential" && !out.credentialId) {
    missing.add("credential");
    out.authType = "password";
    out.overrideCredentialUsername = false;
  }
  if (!out.credentialId) delete out.credentialId;
  if (isRecord(out.protocolAuth)) {
    out.protocolAuth = Object.fromEntries(
      Object.entries(out.protocolAuth).map(([id, login]) => {
        if (!isRecord(login) || login.authType !== "credential") {
          return [id, login];
        }
        if (login.credentialId) return [id, login];
        missing.add("credential");
        return [id, { ...login, authType: "direct" }];
      }),
    );
  }
  if (out.jumpHosts !== undefined) {
    const hops = items(out.jumpHosts);
    const found = hops.filter((hop) => hop.hostId);
    if (found.length < hops.length) missing.add("jumpHosts");
    out.jumpHosts = found;
  }
  if (out.parentHostId === null) missing.add("parentHost");
  if (!out.parentHostId) delete out.parentHostId;
  return { setup: out, missing: [...missing] };
}
