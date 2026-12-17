import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Textarea } from "@/components/textarea";
import { GroupHeading, PANEL } from "@/components/panel-layout";
import { type Host } from "@/types/ui-types";
import { getCredentials } from "@/api/credentials-api";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { resolveHostDefaults } from "@/api/host-defaults-api";
import {
  createQuickConnectHost,
  quickConnectTargets,
} from "@/sidebar/quick-connect-host";
import { useHostProtocols } from "@/sidebar/host-protocols";
import { Select2 } from "@/components/select2";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useSshAuthEditors } from "@/plugin-host/auth-registry";
import {
  useHostActions,
  type HostActionDef,
} from "@/sidebar/host-contributions";
import { usePluginStore } from "@/plugin-host/plugin-store";
import { LoadingState } from "@/components/loading-state";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import {
  pluginSettingsFrom,
  withDefaultPluginSettings,
} from "./host-defaults/quick-connect-defaults";
import { PluginIcon } from "../plugin-icon";

import { kit } from "@/components/kit-looks";
// Core types Quick Connect draws its own fields for.
const INLINE_AUTH_TYPES = new Set(["password", "key", "credential"]);

const LABEL_CLASS = "text-small font-strong text-fg-dim";
const SELECT_CLASS = `flex h-control w-full px-2 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`;

interface QuickConnectPanelProps {
  onConnect: (host: Host, type: string) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <label className={LABEL_CLASS}>{label}</label>
      {children}
    </div>
  );
}

/** How long an empty list of ways to connect counts as still loading. */
const TARGET_WAIT_MS = 4_000;

export function QuickConnectPanel({ onConnect }: QuickConnectPanelProps) {
  const { t } = useTranslation();
  const [host, setHost] = useState("");
  // "ssh", or the id of a plugin protocol offered in Quick Connect.
  const [protocol, setProtocol] = useState("ssh");
  const [port, setPort] = useState("22");
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("root");
  const [authType, setAuthType] = useState("password");
  const [authFields, setAuthFields] = useState<Record<string, unknown>>({});
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [credentialId, setCredentialId] = useState("");
  const [credentials, setCredentials] = useState<
    { id: string; name: string; username: string }[]
  >([]);

  useEffect(() => {
    getCredentials()
      .then((res) => setCredentials(mapCredentials(res)))
      .catch(() => {});
  }, []);

  // Every registered SSH auth type that works for a host that is never saved.
  const { providers } = useSshAuthProviders();
  const authOptions = providers.filter(
    (option) => option.available && option.quickConnect,
  );
  const authEditor = useSshAuthEditors().find(
    (editor) => editor.id === authType,
  );
  const AuthEditor = INLINE_AUTH_TYPES.has(authType)
    ? undefined
    : authEditor?.component;
  const allActions = useHostActions();

  const pluginProtocols = useHostProtocols().filter(
    (entry) => entry.quickConnect,
  );
  const selected = pluginProtocols.find((entry) => entry.id === protocol);
  const isDesktop = !!selected;
  const defaultPort = (id: string) =>
    String(pluginProtocols.find((entry) => entry.id === id)?.defaultPort ?? 22);

  const switchProtocol = (next: string) => {
    // Keep a port the user typed; only swap the protocol default.
    if (port === defaultPort(protocol)) setPort(defaultPort(next));
    setProtocol(next);
  };

  // A host that is never saved still follows the user's host defaults.
  const [defaultPluginSettings, setDefaultPluginSettings] = useState<
    Record<string, Record<string, unknown>>
  >({});
  useEffect(() => {
    resolveHostDefaults({ folder: null })
      .then((values) => setDefaultPluginSettings(pluginSettingsFrom(values)))
      .catch(() => {});
  }, []);

  const buildHost = () =>
    withDefaultPluginSettings(
      createQuickConnectHost({
        ip: host.trim(),
        port: parseInt(port) || parseInt(defaultPort(protocol)),
        username,
        authType: isDesktop ? "password" : authType,
        password,
        key: privateKey,
        credentialId,
        protocol: selected,
        domain: domain || undefined,
        authFields: INLINE_AUTH_TYPES.has(authType) ? undefined : authFields,
      }),
      defaultPluginSettings,
    );

  // One host object per set of inputs: a framed plugin's answer for it is
  // kept, where a new object every render would be asked again forever.
  const previewHost = useMemo(
    buildHost,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      host,
      port,
      username,
      authType,
      password,
      privateKey,
      credentialId,
      protocol,
      selected,
      domain,
      authFields,
      defaultPluginSettings,
    ],
  );
  const targets = quickConnectTargets(allActions, previewHost);

  // Plugins answer which of them can connect a moment after they start, so
  // an empty list means "still asking" until a short wait passes.
  const { settled: pluginsSettled } = usePluginStore();
  const [waitedForTargets, setWaitedForTargets] = useState(false);
  const hasConnectActions = allActions.some(
    (action) => action.kind === "connect",
  );
  useEffect(() => {
    if (targets.length > 0 || !pluginsSettled) {
      setWaitedForTargets(false);
      return;
    }
    const timer = setTimeout(() => setWaitedForTargets(true), TARGET_WAIT_MS);
    return () => clearTimeout(timer);
  }, [targets.length, pluginsSettled]);
  const targetsLoading =
    targets.length === 0 &&
    (!pluginsSettled || (hasConnectActions && !waitedForTargets));

  const connect = (action?: HostActionDef) => {
    if (!host.trim()) return;
    if (!isDesktop && !username) return;
    // The host plugins already answered for, so Enter finds what the
    // Connect button shows.
    const hostConfig = previewHost;
    const target = action ?? targets[0];
    if (!target?.tabType) {
      toast.error(t("newUi.sidebar.quickConnect.noTarget"));
      return;
    }
    onConnect(hostConfig, target.tabType);
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") connect();
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
      <div className={`flex flex-col ${PANEL.gap} ${PANEL.body}`}>
        <GroupHeading title={t("newUi.sidebar.quickConnect.where")} />
        <div className="grid grid-cols-[1fr_5rem] gap-2">
          <Field label={t("newUi.sidebar.quickConnect.protocolLabel")}>
            <Select2
              value={protocol}
              onChange={(e) => switchProtocol(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="ssh">
                {t("newUi.sidebar.quickConnect.sshProtocol")}
              </option>
              {pluginProtocols.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {t(entry.titleKey)}
                </option>
              ))}
            </Select2>
          </Field>
          <Field label={t("newUi.sidebar.quickConnect.portLabel")}>
            <Input
              placeholder={defaultPort(protocol)}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              onKeyDown={onEnter}
              className="h-control text-small"
            />
          </Field>
        </div>
        <Field label={t("newUi.sidebar.quickConnect.hostLabel")}>
          <Input
            placeholder={t("newUi.sidebar.quickConnect.hostPlaceholder")}
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={onEnter}
            className="h-control text-small"
          />
        </Field>
        <GroupHeading
          title={t("newUi.sidebar.quickConnect.who")}
          className="pt-1"
        />
        <Field label={t("newUi.sidebar.quickConnect.usernameLabel")}>
          <Input
            placeholder={t("newUi.sidebar.quickConnect.usernamePlaceholder")}
            value={username}
            onFocus={() => {
              if (username === "root") setUsername("");
            }}
            onBlur={() => {
              if (username === "") setUsername("root");
            }}
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={onEnter}
            className="h-control text-small"
          />
        </Field>
        {!isDesktop && authOptions.length > 0 && (
          <Field label={t("newUi.sidebar.quickConnect.authLabel")}>
            <Select2
              value={authType}
              onChange={(e) => {
                setAuthType(e.target.value);
                setAuthFields({});
              }}
              className={SELECT_CLASS}
            >
              {authOptions.map((option) => (
                <option key={option.type} value={option.type}>
                  {t(option.editorTitleKey ?? option.labelKey)}
                </option>
              ))}
            </Select2>
          </Field>
        )}
        {(isDesktop || authType === "password") && (
          <Field label={t("newUi.sidebar.quickConnect.passwordLabel")}>
            <PasswordInput
              placeholder={t("newUi.sidebar.quickConnect.passwordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={onEnter}
              className="h-control pr-6 text-small"
            />
          </Field>
        )}
        {selected?.quickConnect?.showDomain && (
          <Field label={t("newUi.sidebar.quickConnect.domainLabel")}>
            <Input
              placeholder={t("newUi.sidebar.quickConnect.domainPlaceholder")}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              onKeyDown={onEnter}
              className="h-control text-small"
            />
          </Field>
        )}
        {!isDesktop && authType === "key" && (
          <Field label={t("newUi.sidebar.quickConnect.privateKeyLabel")}>
            <Textarea
              placeholder={t(
                "newUi.sidebar.quickConnect.privateKeyPlaceholder",
              )}
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
              className="h-compact-list resize-none font-mono text-small"
            />
          </Field>
        )}
        {!isDesktop && authType === "credential" && (
          <Field label={t("newUi.sidebar.quickConnect.credentialLabel")}>
            <Select2
              value={credentialId}
              onChange={(e) => {
                const newId = e.target.value;
                setCredentialId(newId);
                const cred = credentials.find((c) => c.id === newId);
                if (cred?.username) setUsername(cred.username);
              }}
              className={SELECT_CLASS}
            >
              <option value="">
                {t("newUi.sidebar.quickConnect.credentialPlaceholder")}
              </option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.username ? `${c.name} (${c.username})` : c.name}
                </option>
              ))}
            </Select2>
          </Field>
        )}
        {!isDesktop && AuthEditor && (
          <AuthEditor
            form={{ ...authFields, ip: host, port, username }}
            setField={(key, value) => {
              if (key === "ip") setHost(String(value ?? ""));
              else if (key === "port") setPort(String(value ?? ""));
              else if (key === "username") setUsername(String(value ?? ""));
              else setAuthFields((current) => ({ ...current, [key]: value }));
            }}
          />
        )}
        <div className="flex flex-col gap-1 pt-2">
          {targetsLoading ? (
            <LoadingState
              compact
              label={t("newUi.sidebar.quickConnect.loadingTargets")}
            />
          ) : targets.length === 0 ? (
            <p className="text-small text-fg-dim">
              {t("newUi.sidebar.quickConnect.noTarget")}
            </p>
          ) : (
            targets.map((action, index) => (
              <button
                key={action.id}
                type="button"
                disabled={!host.trim()}
                onClick={() => connect(action)}
                className={`flex h-control w-full items-center justify-center gap-1 text-small font-strong disabled:pointer-events-none disabled:opacity-50 ${kit.lineBox} ${
                  index === 0
                    ? `text-accent ${kit.pickedColor} ${kit.hoverSelected}`
                    : `text-fg ${kit.lineColor} ${kit.hover}`
                }`}
              >
                <PluginIcon icon={action.icon} className="size-icon" />
                {t("newUi.sidebar.quickConnect.connectToAction", {
                  name: t(action.titleKey),
                })}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
