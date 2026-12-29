import type { EditShape } from "@/edit-conflict/merge";
import {
  listHostProtocols,
  type HostProtocols,
} from "@/registry/host-protocols";
import {
  CORE_NAMESPACE,
  findCoreHostDefault,
  type DefaultOverrides,
} from "@/types/host-defaults";
import { isOwnDefault, withOwnKeys, withoutOwnKey } from "./form-mapping";
import type { HostEditorForm } from "./host-form-data";

/** What an edit of a host changes. */
export interface HostEdit {
  form: HostEditorForm;
  protocols: HostProtocols;
}

type Field = keyof HostEditorForm;

/** Fields that only make sense together. */
const UNITS: Record<string, Field[]> = {
  login: [
    "authType",
    "password",
    "key",
    "keyPassword",
    "keyType",
    "credentialId",
    "overrideCredentialUsername",
    "agentSocketPath",
    "agentIdentity",
  ],
  proxy: [
    "useSocks5",
    "socks5Host",
    "socks5Port",
    "socks5Username",
    "socks5Password",
    "socks5ProxyMode",
    "socks5ProxyChain",
  ],
  placement: ["folder", "parentHostId"],
};
const IN_UNIT = new Set<string>(Object.values(UNITS).flat());
/** Not values of the host, or split up below. */
const SKIPPED = new Set<string>([
  "tagInput",
  "keySubTab",
  "defaultOverrides",
  "protocolAuth",
  "pluginSettings",
]);

/** Saved columns whose value the form may never get. */
const HIDDEN_COLUMNS: Record<string, string> = {
  password: "login",
  key: "login",
  keyPassword: "login",
  sudoPassword: "sudoPassword",
  socks5Password: "proxy",
  socks5ProxyChain: "proxy",
};

/** "pluginSettings.docker.host" as its three pieces; a key may have dots. */
export function splitPart(part: string): [string, string, string] {
  const [group, id = "", ...key] = part.split(".");
  return [group, id, key.join(".")];
}

/** The host default a part follows, when it can follow one. */
export function defaultKeyOf(part: string): string | null {
  const [group, id, key] = splitPart(part);
  if (group === "pluginSettings") return `${id}.${key}`;
  if (group === "protocols") {
    const owner = listHostProtocols().find((item) => item.settingKey === id);
    return owner ? `${owner.pluginId}.${id}` : null;
  }
  const name = { login: "auth", proxy: "socks5" }[group] ?? group;
  return findCoreHostDefault(name) ? `${CORE_NAMESPACE}.${name}` : null;
}

/** A part taken over follows its default, or not, like it did there. */
function takeOwn(
  into: DefaultOverrides | null,
  from: DefaultOverrides | null,
  part: string,
): DefaultOverrides | null {
  const key = defaultKeyOf(part);
  if (!into || !from || !key) return into;
  return isOwnDefault(from, key)
    ? withOwnKeys(into, [key])
    : withoutOwnKey(into, key);
}

function withKey<V>(all: Record<string, V>, key: string, value: V | undefined) {
  const next = { ...all };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

export const hostEditShape: EditShape<HostEdit> = {
  parts: (...edits) => {
    const parts = new Set(Object.keys(UNITS));
    for (const { form, protocols } of edits) {
      for (const field of Object.keys(form)) {
        if (!IN_UNIT.has(field) && !SKIPPED.has(field)) parts.add(field);
      }
      for (const key of Object.keys(protocols)) parts.add(`protocols.${key}`);
      for (const id of Object.keys(form.protocolAuth))
        parts.add(`protocolAuth.${id}`);
      for (const [id, values] of Object.entries(form.pluginSettings)) {
        for (const key of Object.keys(values ?? {})) {
          if (!(key in protocols)) parts.add(`pluginSettings.${id}.${key}`);
        }
      }
    }
    return [...parts];
  },

  read: ({ form, protocols }, part) => {
    const [group, id, key] = splitPart(part);
    if (group === "protocols") return !!protocols[id];
    if (group === "protocolAuth") return form.protocolAuth[id];
    if (group === "pluginSettings") return form.pluginSettings[id]?.[key];
    if (UNITS[group]) return UNITS[group].map((field) => form[field]);
    return form[group as Field];
  },

  take: (into, from, part) => {
    const [group, id, key] = splitPart(part);
    const form = {
      ...into.form,
      defaultOverrides: takeOwn(
        into.form.defaultOverrides,
        from.form.defaultOverrides,
        part,
      ),
    };
    if (group === "protocols") {
      return {
        form,
        protocols: { ...into.protocols, [id]: !!from.protocols[id] },
      };
    }
    if (group === "protocolAuth") {
      form.protocolAuth = withKey(
        form.protocolAuth,
        id,
        from.form.protocolAuth[id],
      );
    } else if (group === "pluginSettings") {
      form.pluginSettings = {
        ...form.pluginSettings,
        [id]: withKey(
          form.pluginSettings[id] ?? {},
          key,
          from.form.pluginSettings[id]?.[key],
        ),
      };
    } else {
      const fields = UNITS[group] ?? [group as Field];
      Object.assign(
        form,
        Object.fromEntries(fields.map((field) => [field, from.form[field]])),
      );
    }
    return { ...into, form };
  },

  hiddenPart: (field) => {
    const [group, id, key] = splitPart(field);
    if (group === "protocolAuth") return `protocolAuth.${id}`;
    if (group === "pluginSettings") {
      const isSwitch = listHostProtocols().some(
        (item) => item.pluginId === id && item.settingKey === key,
      );
      return isSwitch ? null : field;
    }
    return HIDDEN_COLUMNS[field] ?? null;
  },
};
