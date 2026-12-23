import type { HostEditorSectionProps, HostProtocolAuthForm } from "@/app-api";
import {
  PLUGIN_ID,
  remoteOptions,
  type MoonlightTransport,
  type Protocol,
} from "./host-remote";
import {
  readToolbarValues,
  type ToolbarLabels,
  type ToolbarPosition,
} from "./toolbar-settings";
import { type ButtonLayout } from "@/lib/button-layout";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The host editor fields the protocol tabs edit. The logins are core's, under form.protocolAuth (this plugin declares the protocols in its
 * manifest); the options (ports, security, guacd settings) are this plugin's
 * host settings. Both are presented here under the names the tabs use.
 */
export interface RemoteDesktopForm {
  domain: string;
  security: string;
  ignoreCert: boolean;
  rdpPort: number;
  rdpAutoReconnect: boolean;
  rdpAutoResize: boolean;
  vncPort: number;
  ardPort: number;
  telnetPort: number;
  rustdeskPort: number;
  rustdeskId: string;
  rustdeskIdServer: string;
  rustdeskRelayServer: string;
  rustdeskKey: string;
  rustdeskDirect: boolean;
  rustdeskAllowPlain: boolean;
  moonlightPort: number;
  moonlightHostId: number;
  moonlightAppId: number;
  moonlightBitrate: number;
  moonlightFps: number;
  moonlightTransport: MoonlightTransport;
  guacamoleConfig: Record<string, any>;
  enableToolbar: boolean;
  toolbarPosition: ToolbarPosition;
  toolbarLabels: ToolbarLabels;
  toolbarButtons: ButtonLayout;
  rdpAuthType: "direct" | "credential" | "none";
  rdpCredentialId: string;
  rdpUser: string;
  rdpPassword: string;
  vncAuthType: "direct" | "credential";
  vncCredentialId: string;
  vncUser: string;
  vncPassword: string;
  ardAuthType: "direct" | "credential";
  ardCredentialId: string;
  ardUser: string;
  ardPassword: string;
  telnetAuthType: "direct" | "credential";
  telnetCredentialId: string;
  telnetUser: string;
  telnetPassword: string;
  rustdeskAuthType: "direct" | "credential";
  rustdeskCredentialId: string;
  rustdeskPassword: string;
}

export type RemoteFormSetField = <K extends keyof RemoteDesktopForm>(
  key: K,
  value: RemoteDesktopForm[K],
) => void;

/** Tab field name to this plugin's host setting key. */
const SETTING_FOR_FIELD: Partial<Record<keyof RemoteDesktopForm, string>> = {
  rdpPort: "rdpPort",
  rdpAutoReconnect: "rdpAutoReconnect",
  rdpAutoResize: "rdpAutoResize",
  vncPort: "vncPort",
  ardPort: "ardPort",
  telnetPort: "telnetPort",
  rustdeskPort: "rustdeskPort",
  rustdeskId: "rustdeskId",
  rustdeskIdServer: "rustdeskIdServer",
  rustdeskRelayServer: "rustdeskRelayServer",
  rustdeskKey: "rustdeskKey",
  rustdeskDirect: "rustdeskDirect",
  rustdeskAllowPlain: "rustdeskAllowPlain",
  moonlightPort: "moonlightPort",
  moonlightHostId: "moonlightHostId",
  moonlightAppId: "moonlightAppId",
  moonlightBitrate: "moonlightBitrate",
  moonlightFps: "moonlightFps",
  moonlightTransport: "moonlightTransport",
  security: "rdpSecurity",
  ignoreCert: "rdpIgnoreCert",
  enableToolbar: "enableToolbar",
  toolbarPosition: "toolbarPosition",
  toolbarLabels: "toolbarLabels",
  toolbarButtons: "toolbarButtons",
};

type LoginPart = "authType" | "credentialId" | "username" | "password";

/** Tab field name to the protocol login it edits. */
const LOGIN_FOR_FIELD: Partial<
  Record<keyof RemoteDesktopForm, [Protocol, LoginPart | "domain"]>
> = {
  rdpAuthType: ["rdp", "authType"],
  rdpCredentialId: ["rdp", "credentialId"],
  rdpUser: ["rdp", "username"],
  rdpPassword: ["rdp", "password"],
  domain: ["rdp", "domain"],
  vncAuthType: ["vnc", "authType"],
  vncCredentialId: ["vnc", "credentialId"],
  vncUser: ["vnc", "username"],
  vncPassword: ["vnc", "password"],
  ardAuthType: ["ard", "authType"],
  ardCredentialId: ["ard", "credentialId"],
  ardUser: ["ard", "username"],
  ardPassword: ["ard", "password"],
  telnetAuthType: ["telnet", "authType"],
  telnetCredentialId: ["telnet", "credentialId"],
  telnetUser: ["telnet", "username"],
  telnetPassword: ["telnet", "password"],
  rustdeskAuthType: ["rustdesk", "authType"],
  rustdeskCredentialId: ["rustdesk", "credentialId"],
  rustdeskPassword: ["rustdesk", "password"],
};

type PluginSettingsBag = Record<string, Record<string, unknown>>;
type LoginBag = Record<string, HostProtocolAuthForm>;

const EMPTY_LOGIN: HostProtocolAuthForm = {
  authType: "direct",
  credentialId: "",
  username: "",
  password: "",
  fields: {},
};

export function loginOf(
  bag: LoginBag | undefined,
  protocol: Protocol,
): HostProtocolAuthForm {
  const login = bag?.[protocol];
  return login ? { ...EMPTY_LOGIN, ...login } : EMPTY_LOGIN;
}

function patchSettings(
  current: Record<string, unknown>,
  patch: (settings: Record<string, unknown>) => Record<string, unknown>,
): Record<string, unknown> {
  const bag = (current.pluginSettings as PluginSettingsBag | undefined) ?? {};
  const mine = bag[PLUGIN_ID] ?? {};
  return {
    pluginSettings: { ...bag, [PLUGIN_ID]: { ...mine, ...patch(mine) } },
  };
}

/** The form patch that sets one part of a protocol's login. */
export function patchLogin(
  current: Record<string, unknown>,
  protocol: Protocol,
  part: LoginPart | "domain",
  value: unknown,
): Record<string, unknown> {
  const bag = (current.protocolAuth as LoginBag | undefined) ?? {};
  const login = loginOf(bag, protocol);
  const next: HostProtocolAuthForm =
    part === "domain"
      ? { ...login, fields: { ...login.fields, domain: String(value ?? "") } }
      : ({ ...login, [part]: value } as HostProtocolAuthForm);
  return { protocolAuth: { ...bag, [protocol]: next } };
}

/**
 * Every host needs an address, and a device reached by its RustDesk ID may
 * have none, so the ID stands in for it until the user types a real one.
 */
function rustdeskAddress(
  current: Record<string, unknown>,
  key: keyof RemoteDesktopForm,
  value: unknown,
): Record<string, unknown> {
  const bag = current.pluginSettings as PluginSettingsBag | undefined;
  const id = remoteOptions(bag?.[PLUGIN_ID]).rustdeskId.replace(/\s+/g, "");
  const ip = String(current.ip ?? "").trim();
  if (ip && ip !== id) return {};
  if (key === "rustdeskId") return { ip: String(value).replace(/\s+/g, "") };
  if (key === "rustdeskDirect") return { ip: value ? "" : id };
  return {};
}

export function remoteDesktopForm(props: HostEditorSectionProps): {
  form: RemoteDesktopForm;
  setField: RemoteFormSetField;
  setGuacField: (key: string, value: unknown) => void;
} {
  const bag = props.form?.pluginSettings as PluginSettingsBag | undefined;
  const logins = props.form?.protocolAuth as LoginBag | undefined;
  const options = remoteOptions(bag?.[PLUGIN_ID]);
  const toolbar = readToolbarValues(bag?.[PLUGIN_ID] ?? {});
  const rdp = loginOf(logins, "rdp");
  const vnc = loginOf(logins, "vnc");
  const ard = loginOf(logins, "ard");
  const telnet = loginOf(logins, "telnet");
  const rustdesk = loginOf(logins, "rustdesk");
  const form: RemoteDesktopForm = {
    rdpPort: options.rdpPort,
    rdpAutoReconnect: options.rdpAutoReconnect,
    rdpAutoResize: options.rdpAutoResize,
    vncPort: options.vncPort,
    ardPort: options.ardPort,
    telnetPort: options.telnetPort,
    rustdeskPort: options.rustdeskPort,
    rustdeskId: options.rustdeskId,
    rustdeskIdServer: options.rustdeskIdServer,
    rustdeskRelayServer: options.rustdeskRelayServer,
    rustdeskKey: options.rustdeskKey,
    rustdeskDirect: options.rustdeskDirect,
    rustdeskAllowPlain: options.rustdeskAllowPlain,
    moonlightPort: options.moonlightPort,
    moonlightHostId: options.moonlightHostId,
    moonlightAppId: options.moonlightAppId,
    moonlightBitrate: options.moonlightBitrate,
    moonlightFps: options.moonlightFps,
    moonlightTransport: options.moonlightTransport,
    security: options.rdpSecurity,
    ignoreCert: options.rdpIgnoreCert,
    guacamoleConfig: options.guacamoleConfig as Record<string, any>,
    enableToolbar: options.enableToolbar,
    toolbarPosition: toolbar.position,
    toolbarLabels: toolbar.labels,
    toolbarButtons: toolbar.buttons,
    domain: rdp.fields.domain ?? "",
    rdpAuthType: rdp.authType,
    rdpCredentialId: rdp.credentialId,
    rdpUser: rdp.username,
    rdpPassword: rdp.password,
    vncAuthType: vnc.authType === "credential" ? "credential" : "direct",
    vncCredentialId: vnc.credentialId,
    vncUser: vnc.username,
    vncPassword: vnc.password,
    ardAuthType: ard.authType === "credential" ? "credential" : "direct",
    ardCredentialId: ard.credentialId,
    ardUser: ard.username,
    ardPassword: ard.password,
    telnetAuthType: telnet.authType === "credential" ? "credential" : "direct",
    telnetCredentialId: telnet.credentialId,
    telnetUser: telnet.username,
    telnetPassword: telnet.password,
    rustdeskAuthType:
      rustdesk.authType === "credential" ? "credential" : "direct",
    rustdeskCredentialId: rustdesk.credentialId,
    rustdeskPassword: rustdesk.password,
  };

  const setField: RemoteFormSetField = (key, value) => {
    const login = LOGIN_FOR_FIELD[key];
    if (login) {
      props.updateForm((current) =>
        patchLogin(current, login[0], login[1], value),
      );
      return;
    }
    const setting = SETTING_FOR_FIELD[key];
    if (!setting) {
      props.setField(key, value);
      return;
    }
    props.updateForm((current) => ({
      ...patchSettings(current, () => ({ [setting]: value })),
      ...rustdeskAddress(current, key, value),
    }));
  };

  const setGuacField = (key: string, value: unknown) =>
    props.updateForm((current) =>
      patchSettings(current, (mine) => ({
        guacamoleConfig: {
          ...remoteOptions(mine).guacamoleConfig,
          [key]: value,
        },
      })),
    );

  return { form, setField, setGuacField };
}
