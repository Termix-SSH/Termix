/**
 * The host editor's fields, one section at a time: how a saved host fills the
 * form and what a save sends back. A new field goes in one section, both ways.
 */

import {
  HOST_PROTOCOL_SECRET_KEPT,
  type HostProtocolAuthForm,
  type HostProtocolAuthSummary,
} from "@/app-api";
import {
  listHostProtocols,
  protocolPort,
  type HostProtocols,
} from "@/registry/host-protocols";
import { type HostProtocolAuthInput, type SSHHostData } from "@/types";
import { type CustomField } from "@/types/custom-fields";
import { type DefaultOverrides } from "@/types/host-defaults";
import { type Host } from "@/types/ui-types";

type HostSocks5ProxyNode = NonNullable<Host["socks5ProxyChain"]>[number];
type PluginValues = Record<string, Record<string, unknown>>;

/** What a secret field holds while the server keeps the saved value. */
const KEPT_PASSWORD = "existing_password";
const KEPT_KEY = "existing_key";
const KEPT_KEY_PASSWORD = "existing_key_password";
const KEPT_SUDO_PASSWORD = "existing_sudo_password";

/**
 * A saved secret's field: the secret manager reference to show, a placeholder
 * for a value the server keeps to itself, or the value.
 */
const savedSecret = (
  reference: string | undefined,
  stored: boolean | undefined,
  placeholder: string,
  value: string | undefined,
) => reference ?? (stored ? placeholder : (value ?? ""));

/** A secret left alone is not sent, so the saved one stays. */
const sentSecret = (value: string, placeholder: string) =>
  value === placeholder ? undefined : value || null;

/** A row left empty is not a field. */
export function filledCustomFields(fields: CustomField[]): CustomField[] {
  return fields.filter((field) => field.name.trim() || field.value.trim());
}

function aboutFromHost(host: Partial<Host> | null) {
  const h: Partial<Host> = host ?? {};
  return {
    name: h.name ?? "",
    ip: h.ip ?? "",
    username: h.username ?? (host ? "" : "root"),
    sshPort: h.sshPort ?? h.port ?? 22,
    folder: h.folder ?? "",
    parentHostId: h.parentHostId ?? "",
    tags: h.tags ?? ([] as string[]),
    tagInput: "",
    customFields: h.customFields ?? ([] as CustomField[]),
    notes: h.notes ?? "",
    icon: h.icon ?? "",
    // Set in the hosts list. In the form only so a template can carry it.
    color: h.color ?? null,
    pin: h.pin ?? false,
    careful: !!h.careful,
  };
}

function loginFromHost(host: Partial<Host> | null) {
  const h: Partial<Host> = host ?? {};
  // A reference to a secret manager comes back, so the form can show it. With
  // a credential these belong to the credential, not to the host.
  const refs =
    h.authType === "password" || h.authType === "key"
      ? (h.secretRefs ?? {})
      : {};
  return {
    authType: h.authType ?? ("password" as Host["authType"]),
    shareSshAuth: h.shareSshAuth ?? false,
    password: savedSecret(
      refs.password,
      h.hasPassword,
      KEPT_PASSWORD,
      h.password,
    ),
    key: refs.key ?? h.key ?? (h.hasKey ? KEPT_KEY : ""),
    keyPassword: savedSecret(
      refs.keyPassword,
      h.hasKeyPassword,
      KEPT_KEY_PASSWORD,
      h.keyPassword,
    ),
    keyType: h.keyType ?? "auto",
    keySubTab: "paste" as "paste" | "upload",
    credentialId: h.credentialId != null ? String(h.credentialId) : "",
    overrideCredentialUsername: h.overrideCredentialUsername ?? false,
  };
}

function proxyFromHost(host: Partial<Host> | null) {
  const h: Partial<Host> = host ?? {};
  const chain: HostSocks5ProxyNode[] = h.socks5ProxyChain ?? [];
  return {
    useSocks5: h.useSocks5 ?? false,
    socks5Host: h.socks5Host ?? "",
    socks5Port: h.socks5Port ?? 1080,
    socks5Username: h.socks5Username ?? "",
    socks5Password: h.socks5Password ?? "",
    socks5ProxyMode: (chain.length > 0 ? "chain" : "single") as
      "single" | "chain",
    socks5ProxyChain: chain,
  };
}

function routeFromHost(host: Partial<Host> | null) {
  const h: Partial<Host> = host ?? {};
  return {
    connectionOrigin: (h.connectionOrigin ?? null) as "local" | "remote" | null,
    localOnly: h.localOnly ?? false,
    jumpHosts: h.jumpHosts ?? ([] as { hostId: string }[]),
    portKnockSequence:
      h.portKnockSequence ??
      ([] as { port: number; protocol: "tcp" | "udp"; delay: number }[]),
    statusCheckEnabled: h.statusCheckEnabled ?? true,
    statusCheckInterval: (h.statusCheckInterval ?? null) as number | null,
  };
}

function sshFromHost(host: Partial<Host> | null) {
  const h: Partial<Host> = host ?? {};
  const options: NonNullable<Host["sshOptions"]> = h.sshOptions ?? {};
  return {
    forceKeyboardInteractive: h.forceKeyboardInteractive ?? false,
    sudoPassword: savedSecret(
      h.secretRefs?.sudoPassword,
      h.hasSudoPassword,
      KEPT_SUDO_PASSWORD,
      h.sudoPassword,
    ),
    keepaliveInterval: options.keepaliveInterval ?? 60,
    keepaliveCountMax: options.keepaliveCountMax ?? 5,
    allowLegacyAlgorithms: options.allowLegacyAlgorithms ?? true,
    agentForwarding: options.agentForwarding ?? false,
    // Null on a host that forwards from before Termix could ask.
    agentAsk: options.agentAsk ?? (options.agentForwarding ? null : true),
    ipFamily: (options.ipFamily ?? "") as
      "" | "ipv4" | "ipv6" | "prefer-ipv4" | "prefer-ipv6",
    agentSocketPath: options.agentSocketPath ?? "",
    agentIdentity: options.agentIdentity ?? "",
    environmentVariables:
      options.environmentVariables ?? ([] as { key: string; value: string }[]),
  };
}

/** A saved login as the editor form holds it; saved secrets stay behind a placeholder. */
function protocolAuthForm(
  summaries: Record<string, HostProtocolAuthSummary> | undefined,
): Record<string, HostProtocolAuthForm> {
  const form: Record<string, HostProtocolAuthForm> = {};
  for (const [protocol, summary] of Object.entries(summaries ?? {})) {
    const fields: Record<string, string> = { ...(summary.fields ?? {}) };
    for (const key of summary.secretFieldKeys ?? []) {
      fields[key] = HOST_PROTOCOL_SECRET_KEPT;
    }
    form[protocol] = {
      authType:
        summary.authType ?? (summary.credentialId ? "credential" : "direct"),
      credentialId:
        summary.credentialId != null ? String(summary.credentialId) : "",
      username: summary.username ?? "",
      password: summary.hasPassword ? HOST_PROTOCOL_SECRET_KEPT : "",
      fields,
    };
  }
  return form;
}

/**
 * The logins a host save sends: one per plugin protocol the editor knows,
 * removed when its switch is off. A saved secret left alone is not sent.
 */
function protocolAuthPayload(
  form: Record<string, HostProtocolAuthForm>,
  protocols: HostProtocols,
): Record<string, HostProtocolAuthInput | null> {
  const payload: Record<string, HostProtocolAuthInput | null> = {};
  for (const protocol of listHostProtocols()) {
    if (!protocols[protocol.settingKey]) {
      payload[protocol.id] = null;
      continue;
    }
    const login = form[protocol.id];
    if (!login) continue;
    const direct = login.authType === "direct";
    payload[protocol.id] = {
      authType: login.authType,
      credentialId:
        login.authType === "credential" && login.credentialId
          ? Number(login.credentialId)
          : null,
      username: direct ? login.username || null : null,
      ...(direct && login.password !== HOST_PROTOCOL_SECRET_KEPT
        ? { password: login.password || null }
        : {}),
      fields: Object.fromEntries(
        Object.entries(login.fields).filter(
          ([, value]) => value !== HOST_PROTOCOL_SECRET_KEPT,
        ),
      ),
    };
  }
  return payload;
}

function pluginsFromHost(host: Partial<Host> | null) {
  const h: Partial<Host> = host ?? {};
  return {
    // Each plugin protocol's login, edited by that plugin's host editor tab.
    protocolAuth: protocolAuthForm(h.protocolAuth),
    // Host-scope plugin settings, keyed by plugin id. Loaded with the host and
    // saved through the plugin's own scoped route, not in the host payload.
    pluginSettings: (h.pluginSettings ?? {}) as PluginValues,
    // Host default keys the host sets itself; the rest follow its defaults.
    // Null until known, for a host saved before host defaults.
    defaultOverrides: (host
      ? (h.defaultOverrides ?? null)
      : {}) as DefaultOverrides | null,
  };
}

export function formFromHost(host: Partial<Host> | null) {
  return {
    ...aboutFromHost(host),
    ...loginFromHost(host),
    ...proxyFromHost(host),
    ...routeFromHost(host),
    ...sshFromHost(host),
    ...pluginsFromHost(host),
  };
}

export type HostEditorForm = ReturnType<typeof formFromHost>;

function aboutToSave(form: HostEditorForm) {
  return {
    name: form.name,
    ip: form.ip,
    username: form.username,
    folder: form.folder,
    parentHostId: form.parentHostId ? Number(form.parentHostId) : null,
    tags: form.tags,
    pin: form.pin,
    careful: form.careful,
    notes: form.notes,
    customFields: filledCustomFields(form.customFields),
    icon: form.icon || null,
    color: form.color,
    sshPort: Number(form.sshPort),
  };
}

/**
 * Only the fields of the selected method, so switching method (on a cloned
 * host, say) leaves no credential or key behind for the server to resolve.
 */
function loginToSave(form: HostEditorForm) {
  const usesKey = form.authType === "key";
  const usesCredential = form.authType === "credential";
  const usesPassword =
    form.authType === "password" || usesKey || usesCredential;
  return {
    authType: form.authType,
    shareSshAuth: form.shareSshAuth,
    password: usesPassword ? sentSecret(form.password, KEPT_PASSWORD) : null,
    key: usesKey ? sentSecret(form.key, KEPT_KEY) : null,
    keyPassword: usesKey
      ? sentSecret(form.keyPassword, KEPT_KEY_PASSWORD)
      : null,
    keyType: usesKey && form.keyType !== "auto" ? form.keyType : null,
    credentialId:
      usesCredential && form.credentialId ? Number(form.credentialId) : null,
    overrideCredentialUsername: form.overrideCredentialUsername,
  };
}

/** One proxy or a chain: the other one is cleared. */
function proxyToSave(form: HostEditorForm) {
  const single = form.socks5ProxyMode === "single";
  return {
    useSocks5: form.useSocks5,
    socks5Host: single ? form.socks5Host || null : null,
    socks5Port: single ? form.socks5Port || null : null,
    socks5Username: single ? form.socks5Username || null : null,
    socks5Password: single ? form.socks5Password || null : null,
    socks5ProxyChain: single ? null : form.socks5ProxyChain,
  };
}

function routeToSave(form: HostEditorForm) {
  return {
    connectionOrigin: form.connectionOrigin,
    localOnly: form.localOnly,
    // The editor keeps ids as strings; the API and every backend lookup take
    // a number, and a string id does not compare equal on Postgres/MySQL.
    jumpHosts: form.jumpHosts.map((j) => ({ hostId: Number(j.hostId) })),
    portKnockSequence: form.portKnockSequence,
    statusCheckEnabled: form.statusCheckEnabled,
    statusCheckInterval: form.statusCheckInterval,
  };
}

function sshOptionsToSave(
  form: HostEditorForm,
): NonNullable<SSHHostData["sshOptions"]> {
  const usesAgent = form.authType === "agent";
  return {
    keepaliveInterval: Number(form.keepaliveInterval),
    keepaliveCountMax: Number(form.keepaliveCountMax),
    allowLegacyAlgorithms: form.allowLegacyAlgorithms,
    agentForwarding: form.agentForwarding,
    ...(form.agentForwarding && form.agentAsk !== null
      ? { agentAsk: form.agentAsk }
      : {}),
    ...(form.ipFamily ? { ipFamily: form.ipFamily } : {}),
    agentSocketPath: usesAgent ? form.agentSocketPath || null : null,
    agentIdentity: usesAgent ? form.agentIdentity || null : null,
    environmentVariables: form.environmentVariables.filter((row) =>
      row.key.trim(),
    ),
  };
}

/** With SSH off these are left out, so the stored values stay as they are. */
function sshToSave(form: HostEditorForm, protocols: HostProtocols) {
  return {
    enableSsh: protocols.enableSsh,
    forceKeyboardInteractive: form.forceKeyboardInteractive,
    ...(protocols.enableSsh
      ? {
          sudoPassword:
            form.sudoPassword === KEPT_SUDO_PASSWORD
              ? undefined
              : form.sudoPassword || "",
          sshOptions: sshOptionsToSave(form),
        }
      : {}),
  };
}

function pluginsToSave(form: HostEditorForm, protocols: HostProtocols) {
  // With SSH off, the host's primary protocol is the first plugin protocol
  // switched on, and its port stands in for the host port.
  const primary = protocols.enableSsh
    ? undefined
    : listHostProtocols().find((protocol) => protocols[protocol.settingKey]);
  return {
    connectionType: primary?.id ?? "ssh",
    port: primary
      ? protocolPort(form.pluginSettings, primary)
      : Number(form.sshPort),
    protocolAuth: protocolAuthPayload(form.protocolAuth, protocols),
    ...(form.defaultOverrides
      ? { defaultOverrides: form.defaultOverrides }
      : {}),
  };
}

export function payloadFromForm(
  form: HostEditorForm,
  protocols: HostProtocols,
): SSHHostData {
  return {
    ...aboutToSave(form),
    ...loginToSave(form),
    ...proxyToSave(form),
    ...routeToSave(form),
    ...sshToSave(form, protocols),
    ...pluginsToSave(form, protocols),
  };
}
