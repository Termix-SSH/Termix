import { Button } from "@/components/button";
import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Textarea } from "@/components/textarea";
import { FormPage } from "@/components/form-page";
import { FormRow } from "@/components/form-row";
import {
  AdvancedBlock,
  SectionCard,
  SectionColumns,
} from "@/components/section-card";
import { type Host } from "@/types/ui-types";
import { getCredentials } from "@/api/credentials-api";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { resolveHostDefaults } from "@/api/host-defaults-api";
import {
  createQuickConnectHost,
  quickConnectTargets,
} from "@/sidebar/quick-connect-host";
import { useHostProtocols } from "@/sidebar/host-protocols";
import { Select } from "@/components/select";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useSshAuthEditors } from "@/plugin-host/auth-registry";
import {
  useHostActions,
  type HostActionDef,
} from "@/sidebar/host-contributions";
import { usePluginStore } from "@/plugin-host/plugin-store";
import { LoadingState } from "@/components/loading-state";
import { TerminalIcon } from "@/components/icons";
import { useExtensions, useTranslation } from "@/app-api";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  QUICK_CONNECT_POINT,
  type QuickConnectForm,
} from "@/sidebar/quick-connect-forms";
import { toast } from "sonner";
import {
  pluginSettingsFrom,
  withDefaultPluginSettings,
} from "./host-defaults/quick-connect-defaults";
import { PluginIcon } from "../shell/plugin-icon";
import { QuickConnectFields } from "./QuickConnectFields";
import { fieldDefaults } from "@/sidebar/field-defaults";
import {
  NOTHING_ALLOWED,
  requestDraft,
  requestFields,
  savedHostsFor,
  shownFields,
} from "./connect-request";
import { ConnectRequestCards } from "./ConnectRequestCards";
import { requestManage } from "@/manage/manage-requests";
import type { DesktopConnectRequest } from "@/types/desktop-bridge";

// Core types Quick Connect draws its own fields for.
const INLINE_AUTH_TYPES = new Set(["password", "key", "credential"]);

interface QuickConnectPanelProps {
  onConnect: (host: Host, type: string) => void;
  /** A link or .rdp file to ask about, which fills the form in. */
  request?: DesktopConnectRequest;
  savedHosts?: Host[];
  /** Connecting, saving or cancelling, whatever ends the question. */
  onRequestDone?: (cancelled: boolean) => void;
}

/**
 * A key or click meant for something else must not connect, so the buttons
 * wait a moment after a request comes up.
 */
const ASK_FIRST_MS = 1_000;

function useAskedLongEnough(asking: boolean): boolean {
  const [ready, setReady] = useState(!asking);
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setReady(true), ASK_FIRST_MS);
    return () => clearTimeout(timer);
  }, [asking]);
  return ready;
}

/** How long an empty list of ways to connect counts as still loading. */
const TARGET_WAIT_MS = 4_000;

/**
 * Connect to an address without saving a host: every protocol a saved host
 * can use, with the ways to open it as buttons in the action row.
 */
export function QuickConnectPanel({
  onConnect,
  request,
  savedHosts = [],
  onRequestDone,
}: QuickConnectPanelProps) {
  const { t } = useTranslation();
  const askedLongEnough = useAskedLongEnough(!!request);
  const [choices, setChoices] = useState(NOTHING_ALLOWED);
  const [host, setHost] = useState(request?.host ?? "");
  // "ssh", or the id of a plugin protocol offered in Quick Connect.
  const [protocol, setProtocol] = useState<string>(request?.protocol ?? "ssh");
  const [typedPort, setPort] = useState<string | null>(
    request ? (request.port ? String(request.port) : null) : "22",
  );
  const [domain, setDomain] = useState(request?.domain ?? "");
  const [fields, setFields] = useState<Record<string, string>>(() =>
    request ? shownFields(request) : {},
  );
  const [username, setUsername] = useState(
    request
      ? (request.username ?? (request.protocol === "ssh" ? "root" : ""))
      : "root",
  );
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
  const isOther = !!selected;
  const options = selected?.quickConnect;
  const extraFields = options?.fields ?? [];
  const advancedFields = extraFields.filter((field) => field.advanced);
  const defaultPort = (id: string) =>
    String(pluginProtocols.find((entry) => entry.id === id)?.defaultPort ?? 22);
  // A link without a port means the protocol's own, known once it is loaded.
  const port = typedPort ?? defaultPort(protocol);
  // Without the feature behind it the form would quietly turn into SSH.
  const protocolMissing =
    !!request && request.protocol !== "ssh" && selected === undefined;

  const switchProtocol = (next: string) => {
    // Keep a port the user typed; only swap the protocol default.
    if (port === defaultPort(protocol)) setPort(defaultPort(next));
    setProtocol(next);
    setFields(
      fieldDefaults(
        pluginProtocols.find((entry) => entry.id === next)?.quickConnect
          ?.fields,
      ),
    );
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
        port:
          (!options?.noPort && parseInt(port)) ||
          parseInt(defaultPort(protocol)),
        username: options?.noUsername ? "" : username,
        authType: isOther ? "password" : authType,
        password,
        key: privateKey,
        credentialId,
        protocol: selected,
        domain: domain || undefined,
        fields: isOther
          ? { ...fields, ...(request && requestFields(request, choices)) }
          : undefined,
        authFields: INLINE_AUTH_TYPES.has(authType) ? undefined : authFields,
      }),
      defaultPluginSettings,
    );

  // One host object per set of inputs: a framed plugin's answer for it is
  // kept, where a new object every render would be asked again forever.
  const previewHost = useMemo(
    buildHost,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one host object per set of inputs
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
      fields,
      authFields,
      defaultPluginSettings,
      choices,
    ],
  );
  const targets = protocolMissing
    ? []
    : quickConnectTargets(allActions, previewHost);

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

  const missingField = extraFields.some(
    (field) => field.required && !fields[field.key]?.trim(),
  );
  const ready =
    !!host.trim() && !missingField && !protocolMissing && askedLongEnough;

  const connect = (action?: HostActionDef) => {
    if (!ready) return;
    if (!isOther && !username) return;
    // The host plugins already answered for, so Enter finds what the
    // Connect button shows.
    const target = action ?? targets[0];
    if (!target?.tabType) {
      toast.error(t("newUi.sidebar.quickConnect.noTarget"));
      return;
    }
    onConnect(previewHost, target.tabType);
    onRequestDone?.(false);
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") connect();
  };

  const actions = targetsLoading ? (
    <LoadingState
      compact
      label={t("newUi.sidebar.quickConnect.loadingTargets")}
    />
  ) : targets.length === 0 ? (
    <span className="px-1 text-small text-fg-dim">
      {t("newUi.sidebar.quickConnect.noTarget")}
    </span>
  ) : (
    targets.map((action, index) => (
      <Button
        key={action.id}
        variant={index === 0 ? "primary" : "normal"}
        disabled={!ready}
        onClick={() => connect(action)}
      >
        <PluginIcon icon={action.icon} />
        {t("newUi.sidebar.quickConnect.connectToAction", {
          name: t(action.titleKey),
        })}
      </Button>
    ))
  );

  const requestActions = request && (
    <Button
      disabled={!askedLongEnough}
      onClick={() => {
        requestManage({
          kind: "host",
          hostId: null,
          draft: requestDraft(request, { host, port, username, domain }),
        });
        onRequestDone?.(false);
      }}
    >
      {t("connectRequest.save")}
    </Button>
  );

  const fieldRows = (rows: typeof extraFields) => (
    <QuickConnectFields
      fields={rows}
      values={fields}
      onChange={(key, value) =>
        setFields((current) => ({ ...current, [key]: value }))
      }
      onEnter={onEnter}
    />
  );

  const isMobile = useIsMobile();
  const forms = useExtensions<QuickConnectForm>(QUICK_CONNECT_POINT).filter(
    (form) => !(form.hideOnPhone && isMobile),
  );
  const OwnForm = forms.find((form) => form.id === protocol)?.components.form;

  const protocolOptions = [
    {
      value: "ssh",
      label: t("newUi.sidebar.quickConnect.sshProtocol"),
      icon: <TerminalIcon />,
    },
    ...pluginProtocols.map((entry) => ({
      value: entry.id,
      label: t(entry.titleKey),
      icon: <PluginIcon icon={entry.icon} />,
    })),
    ...forms.map((form) => ({
      value: form.id,
      label: form.title(),
      icon: <PluginIcon icon={form.icon} />,
    })),
  ];
  const protocolRow = (
    <FormRow
      label={t("newUi.sidebar.quickConnect.protocolLabel")}
      error={
        protocolMissing && pluginsSettled
          ? t("connectRequest.protocolOff")
          : undefined
      }
    >
      {request ? (
        <Input value={request.protocol.toUpperCase()} readOnly />
      ) : (
        <Select
          value={protocol}
          onValueChange={switchProtocol}
          options={protocolOptions}
        />
      )}
    </FormRow>
  );
  if (OwnForm) return <OwnForm protocolRow={protocolRow} />;

  return (
    <FormPage
      actions={
        <>
          {actions}
          {requestActions}
        </>
      }
      end={
        request && (
          <Button variant="ghost" onClick={() => onRequestDone?.(true)}>
            {t("common.cancel")}
          </Button>
        )
      }
    >
      <SectionColumns>
        {request && (
          <ConnectRequestCards
            request={request}
            choices={choices}
            onChoices={setChoices}
            gateway={fields["gateway-hostname"] ?? ""}
            saved={savedHostsFor(request, savedHosts, allActions)}
            ready={askedLongEnough}
            onConnectSaved={(saved, tabType) => {
              onConnect(saved, tabType);
              onRequestDone?.(false);
            }}
          />
        )}
        <SectionCard title={t("hosts.connection")} icon={null}>
          {protocolRow}
          <FormRow
            label={t(options?.addressLabelKey ?? "hostEditor.address")}
            hint={options?.addressHintKey && t(options.addressHintKey)}
          >
            <Input
              placeholder={
                options?.addressLabelKey
                  ? undefined
                  : t("newUi.sidebar.quickConnect.hostPlaceholder")
              }
              value={host}
              onChange={(e) => setHost(e.target.value)}
              onKeyDown={onEnter}
              autoFocus={!request}
            />
          </FormRow>
          {!options?.noPort && (
            <FormRow label={t("newUi.sidebar.quickConnect.portLabel")}>
              <Input
                placeholder={defaultPort(protocol)}
                value={port}
                inputMode="numeric"
                onChange={(e) => setPort(e.target.value)}
                onKeyDown={onEnter}
                className="w-short-field"
              />
            </FormRow>
          )}
          {fieldRows(extraFields.filter((field) => !field.advanced))}
          {advancedFields.length > 0 && (
            <AdvancedBlock>{fieldRows(advancedFields)}</AdvancedBlock>
          )}
        </SectionCard>
        <SectionCard title={t("hosts.authentication")} icon={null}>
          {!options?.noUsername && (
            <FormRow label={t("newUi.sidebar.quickConnect.usernameLabel")}>
              <Input
                placeholder={t(
                  "newUi.sidebar.quickConnect.usernamePlaceholder",
                )}
                value={username}
                onFocus={() => {
                  if (username === "root") setUsername("");
                }}
                onBlur={() => {
                  if (username === "") setUsername("root");
                }}
                onChange={(e) => setUsername(e.target.value)}
                onKeyDown={onEnter}
              />
            </FormRow>
          )}
          {!isOther && authOptions.length > 0 && (
            <FormRow label={t("hostEditor.signInWith")}>
              <Select
                value={authType}
                onChange={(e) => {
                  setAuthType(e.target.value);
                  setAuthFields({});
                }}
              >
                {authOptions.map((option) => (
                  <option key={option.type} value={option.type}>
                    {t(option.editorTitleKey ?? option.labelKey)}
                  </option>
                ))}
              </Select>
            </FormRow>
          )}
          {(isOther || authType === "password") && (
            <FormRow label={t("newUi.sidebar.quickConnect.passwordLabel")}>
              <PasswordInput
                placeholder={t(
                  "newUi.sidebar.quickConnect.passwordPlaceholder",
                )}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={onEnter}
              />
            </FormRow>
          )}
          {selected?.quickConnect?.showDomain && (
            <FormRow label={t("newUi.sidebar.quickConnect.domainLabel")}>
              <Input
                placeholder={t("newUi.sidebar.quickConnect.domainPlaceholder")}
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                onKeyDown={onEnter}
              />
            </FormRow>
          )}
          {!isOther && authType === "key" && (
            <FormRow label={t("newUi.sidebar.quickConnect.privateKeyLabel")}>
              <Textarea
                placeholder={t(
                  "newUi.sidebar.quickConnect.privateKeyPlaceholder",
                )}
                value={privateKey}
                onChange={(e) => setPrivateKey(e.target.value)}
                className="h-compact-list resize-none font-mono"
              />
            </FormRow>
          )}
          {!isOther && authType === "credential" && (
            <FormRow label={t("newUi.sidebar.quickConnect.credentialLabel")}>
              <Select
                value={credentialId}
                onChange={(e) => {
                  const newId = e.target.value;
                  setCredentialId(newId);
                  const cred = credentials.find((c) => c.id === newId);
                  if (cred?.username) setUsername(cred.username);
                }}
              >
                <option value="">
                  {t("newUi.sidebar.quickConnect.credentialPlaceholder")}
                </option>
                {credentials.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.username ? `${c.name} (${c.username})` : c.name}
                  </option>
                ))}
              </Select>
            </FormRow>
          )}
          {!isOther && AuthEditor && (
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
        </SectionCard>
      </SectionColumns>
    </FormPage>
  );
}
