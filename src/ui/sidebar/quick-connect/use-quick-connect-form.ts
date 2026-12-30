import { useEffect, useMemo, useState } from "react";
import { resolveHostDefaults } from "@/api/host-defaults-api";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useSshAuthEditors } from "@/registry/auth-registry";
import { useHostProtocols } from "@/registry/host-protocols";
import { fieldDefaults } from "@/sidebar/field-defaults";
import { createQuickConnectHost } from "@/sidebar/quick-connect-host";
import type { DesktopConnectRequest } from "@/types/desktop-bridge";
import type { TypedAddress } from "@/lib/typed-address";
import {
  NOTHING_ALLOWED,
  requestFields,
  startValues,
} from "../connect-request";
import {
  pluginSettingsFrom,
  withDefaultPluginSettings,
} from "../host-defaults/quick-connect-defaults";

/** Core types Quick Connect draws its own fields for. */
export const INLINE_AUTH_TYPES = new Set(["password", "key", "credential"]);

/** A host that is never saved still follows the user's host defaults. */
function useDefaultPluginSettings() {
  const [settings, setSettings] = useState<
    Record<string, Record<string, unknown>>
  >({});
  useEffect(() => {
    resolveHostDefaults({ folder: null })
      .then((values) => setSettings(pluginSettingsFrom(values)))
      .catch(() => {});
  }, []);
  return settings;
}

/** The protocol Quick Connect has picked: SSH, or one a plugin offers. */
function usePickedProtocol(
  start: ReturnType<typeof startValues>,
  request: DesktopConnectRequest | undefined,
) {
  // "ssh", or the id of a plugin protocol offered in Quick Connect.
  const [protocol, setProtocol] = useState(start.protocol);
  const [typedPort, setPort] = useState(start.port);
  const [fields, setFields] = useState(start.fields);
  const all = useHostProtocols().filter((entry) => entry.quickConnect);
  const selected = all.find((entry) => entry.id === protocol);
  const defaultPort = (id: string) =>
    String(all.find((entry) => entry.id === id)?.defaultPort ?? 22);
  // A link without a port means the protocol's own, known once it is loaded.
  const port = typedPort ?? defaultPort(protocol);

  return {
    protocol,
    all,
    selected,
    options: selected?.quickConnect,
    port,
    setPort,
    defaultPort: defaultPort(protocol),
    fields,
    setField: (key: string, value: string) =>
      setFields((current) => ({ ...current, [key]: value })),
    // Without the feature behind it the form would quietly turn into SSH.
    missing: !!request && request.protocol !== "ssh" && selected === undefined,
    switchTo: (next: string) => {
      // Keep a port the user typed; only swap the protocol default.
      if (port === defaultPort(protocol)) setPort(defaultPort(next));
      setProtocol(next);
      setFields(
        fieldDefaults(
          all.find((entry) => entry.id === next)?.quickConnect?.fields,
        ),
      );
    },
  };
}

/** How to sign in: a password, key or credential, or a plugin's own way. */
function useQuickLogin(start: ReturnType<typeof startValues>) {
  const [username, setUsername] = useState(start.username);
  const [authType, setAuthType] = useState("password");
  const [authFields, setAuthFields] = useState<Record<string, unknown>>({});
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [credentialId, setCredentialId] = useState("");
  // Every registered SSH auth type that works for a host that is never saved.
  const { providers } = useSshAuthProviders();
  const editor = useSshAuthEditors().find((item) => item.id === authType);

  return {
    username,
    setUsername,
    authType,
    setAuthType: (next: string) => {
      setAuthType(next);
      setAuthFields({});
    },
    authFields,
    setAuthField: (key: string, value: unknown) =>
      setAuthFields((current) => ({ ...current, [key]: value })),
    password,
    setPassword,
    privateKey,
    setPrivateKey,
    credentialId,
    setCredentialId,
    options: providers.filter(
      (option) => option.available && option.quickConnect,
    ),
    Editor: INLINE_AUTH_TYPES.has(authType) ? undefined : editor?.component,
  };
}

/** Everything typed into Quick Connect, and the unsaved host it makes. */
export function useQuickConnectForm(
  request: DesktopConnectRequest | undefined,
  typed: TypedAddress | undefined,
) {
  const [start] = useState(() => startValues(request, typed));
  const [host, setHost] = useState(start.host);
  const [domain, setDomain] = useState(start.domain);
  const [choices, setChoices] = useState(NOTHING_ALLOWED);
  const protocol = usePickedProtocol(start, request);
  const login = useQuickLogin(start);
  const defaults = useDefaultPluginSettings();
  const { selected, options, port, fields } = protocol;
  const isOther = !!selected;

  const buildHost = () =>
    withDefaultPluginSettings(
      createQuickConnectHost({
        ip: host.trim(),
        port:
          (!options?.noPort && parseInt(port)) ||
          parseInt(protocol.defaultPort),
        username: options?.noUsername ? "" : login.username,
        authType: isOther ? "password" : login.authType,
        password: login.password,
        key: login.privateKey,
        credentialId: login.credentialId,
        protocol: selected,
        domain: domain || undefined,
        fields: isOther
          ? { ...fields, ...(request && requestFields(request, choices)) }
          : undefined,
        authFields: INLINE_AUTH_TYPES.has(login.authType)
          ? undefined
          : login.authFields,
      }),
      defaults,
    );

  // One host object per set of inputs: a framed plugin's answer for it is
  // kept, where a new object every render would be asked again forever.
  const previewHost = useMemo(
    buildHost,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one host object per set of inputs
    [
      host,
      port,
      login.username,
      login.authType,
      login.password,
      login.privateKey,
      login.credentialId,
      protocol.protocol,
      selected,
      domain,
      fields,
      login.authFields,
      defaults,
      choices,
    ],
  );

  return {
    host,
    setHost,
    domain,
    setDomain,
    choices,
    setChoices,
    protocol,
    login,
    isOther,
    previewHost,
  };
}

export type QuickConnectState = ReturnType<typeof useQuickConnectForm>;
