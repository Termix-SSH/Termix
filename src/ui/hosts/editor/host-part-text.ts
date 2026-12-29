import type { TFunction } from "i18next";
import type { PluginSummary } from "@/api/plugins-api";
import type { ValueText } from "@/edit-conflict/EditConflictView";
import type { SshAuthTypeOption } from "@/hooks/useSshAuthProviders";
import { pluginKey } from "@/lib/plugin-i18n";
import { listHostProtocols } from "@/registry/host-protocols";
import type { Host } from "@/types/ui-types";
import { hostEditShape, splitPart, type HostEdit } from "./host-edit-shape";
import type { CredentialOption } from "./quick-created-credential";

const LABELS: Record<string, string> = {
  login: "hostEditor.signIn",
  proxy: "hosts.useSocks5Proxy",
  placement: "hosts.folder",
  name: "hostEditor.name",
  ip: "hostEditor.address",
  username: "hosts.username",
  sshPort: "hostEditor.port",
  shareSshAuth: "hosts.shareSshAuthLabel",
  tags: "hosts.tags",
  customFields: "hostEditor.customFields",
  notes: "hostEditor.notes",
  icon: "hostEditor.icon",
  color: "nav.color",
  pin: "hostEditor.pinToTop",
  careful: "careful.setting",
  connectionOrigin: "hostTools.connectFromDesktop",
  localOnly: "hosts.localOnly",
  forceKeyboardInteractive: "hosts.forceKeyboardInteractiveLabel",
  sudoPassword: "hosts.sudoPasswordLabel",
  keepaliveInterval: "hosts.keepaliveIntervalLabel",
  keepaliveCountMax: "hosts.maxKeepaliveMisses",
  allowLegacyAlgorithms: "hosts.allowLegacyAlgorithmsLabel",
  agentForwarding: "hosts.sshAgentForwardingLabel",
  agentAsk: "hosts.agentAskLabel",
  ipFamily: "manage.ipFamilyLabel",
  environmentVariables: "hosts.environmentVariablesLabel",
  jumpHosts: "hostEditor.goThrough",
  portKnockSequence: "hosts.portKnockingSequence",
  statusCheckEnabled: "hosts.enableStatusChecks",
  statusCheckInterval: "hosts.checkIntervalS",
};

function pluginField(plugins: PluginSummary[], id: string, key: string) {
  const host = plugins.find((plugin) => plugin.id === id)?.contributes?.settings
    ?.host;
  if (host?.enableKey === key)
    return { type: "boolean", labelKey: host.enableLabelKey, options: [] };
  return host?.fields.find((field) => field.key === key);
}

/** The name of a part, as the host form shows it. */
export function hostPartLabel(
  t: TFunction,
  plugins: PluginSummary[],
  part: string,
): string {
  const [group, id, key] = splitPart(part);
  if (group === "protocols") {
    const owner = listHostProtocols().find((item) => item.settingKey === id);
    return owner ? t(owner.titleKey) : "SSH";
  }
  if (group === "protocolAuth") {
    const owner = listHostProtocols().find((item) => item.id === id);
    return `${owner ? t(owner.titleKey) : id} | ${t("hostEditor.signIn")}`;
  }
  if (group === "pluginSettings") {
    const name = t(pluginKey(id, "plugin.name"), { defaultValue: id });
    const labelKey = pluginField(plugins, id, key)?.labelKey;
    return `${name} | ${labelKey ? t(pluginKey(id, labelKey), { defaultValue: key }) : key}`;
  }
  return LABELS[group] ? t(LABELS[group]) : group;
}

export interface HostPartNames {
  plugins: PluginSummary[];
  hosts: Host[];
  credentials: CredentialOption[];
  findMethod: (type: string) => SshAuthTypeOption | undefined;
}

/** What a part is set to. Null for a secret, which is never shown. */
export function hostPartText(
  t: TFunction,
  names: HostPartNames,
  edit: HostEdit,
  part: string,
): ValueText {
  const { form } = edit;
  const [group, id, key] = splitPart(part);
  const hostName = (hostId: string) =>
    names.hosts.find((host) => host.id === String(hostId))?.name ?? hostId;
  const method = (type: string, credentialId: string, username?: string) => {
    if (type === "credential") {
      const used = names.credentials.find((item) => item.id === credentialId);
      return used?.name ?? t("hosts.storedCredential");
    }
    const option = names.findMethod(type);
    const labelKey = option?.editorTitleKey ?? option?.labelKey;
    const name = labelKey ? t(labelKey, { defaultValue: type }) : type;
    return username ? `${name}, ${username}` : name;
  };
  switch (group) {
    case "login":
      return method(form.authType, form.credentialId);
    case "protocolAuth": {
      const login = form.protocolAuth[id];
      if (!login) return "";
      return login.authType === "direct"
        ? login.username
        : method(login.authType, login.credentialId);
    }
    case "proxy":
      if (!form.useSocks5) return t("editConflict.off");
      return form.socks5ProxyMode === "chain"
        ? form.socks5ProxyChain
            .map((node) => `${node.host}:${node.port}`)
            .join("\n")
        : `${form.socks5Host}:${form.socks5Port}`;
    case "placement":
      return form.parentHostId ? hostName(form.parentHostId) : form.folder;
    case "sudoPassword":
      return null;
    case "jumpHosts":
      return form.jumpHosts.map((jump) => hostName(jump.hostId)).join("\n");
    case "customFields":
      return form.customFields
        .map((field) => `${field.name}: ${field.value}`)
        .join("\n");
    // A value can be a secret, so only the names show.
    case "environmentVariables":
      return form.environmentVariables.map((row) => row.key).join("\n");
    case "portKnockSequence":
      return form.portKnockSequence
        .map((knock) => `${knock.port} ${knock.protocol}`)
        .join("\n");
    case "pluginSettings": {
      const field = pluginField(names.plugins, id, key);
      if (!field || field.type === "secret") return null;
      const value = form.pluginSettings[id]?.[key];
      const option = field.options?.find((item) => item.value === value);
      if (option) return t(pluginKey(id, option.labelKey));
      return plain(t, value);
    }
    default:
      return plain(t, hostEditShape.read(edit, part));
  }
}

function plain(t: TFunction, value: unknown): ValueText {
  if (value === undefined || value === null) return "";
  if (typeof value === "boolean")
    return t(value ? "editConflict.on" : "editConflict.off");
  if (Array.isArray(value) && value.every((item) => typeof item === "string"))
    return value.join(", ");
  return typeof value === "object" ? null : String(value);
}
