import { useEffect, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useExtensions, useTranslation, type TranslateFn } from "@/app-api";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { FormRow } from "@/components/form-row";
import { TerminalIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { LoadingState } from "@/components/loading-state";
import { SectionColumns } from "@/components/section-card";
import { Select } from "@/components/select";
import { useIsMobile } from "@/hooks/use-mobile";
import type { TypedAddress } from "@/lib/typed-address";
import { requestManage } from "@/manage/manage-requests";
import type { HostActionDef } from "@/registry/host-contributions";
import { usePluginStore } from "@/registry/plugin-store";
import {
  QUICK_CONNECT_POINT,
  type QuickConnectForm,
} from "@/sidebar/quick-connect-forms";
import type { DesktopConnectRequest } from "@/types/desktop-bridge";
import { type Host } from "@/types/ui-types";
import { PluginIcon } from "../shell/plugin-icon";
import { requestDraft, savedHostsFor } from "./connect-request";
import { ConnectRequestCards } from "./ConnectRequestCards";
import { QuickConnectAddress } from "./quick-connect/QuickConnectAddress";
import { QuickConnectLogin } from "./quick-connect/QuickConnectLogin";
import {
  useQuickConnectForm,
  type QuickConnectState,
} from "./quick-connect/use-quick-connect-form";
import { useQuickConnectTargets } from "./quick-connect/use-quick-connect-targets";

interface QuickConnectPanelProps {
  onConnect: (host: Host, type: string) => void;
  /** A link or .rdp file to ask about, which fills the form in. */
  request?: DesktopConnectRequest;
  /** An address typed in Find anything, which fills the form in. */
  typed?: TypedAddress;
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

/** The buttons that open the typed host, or why there are none. */
function ConnectButtons({
  targets,
  loading,
  disabled,
  onConnect,
}: {
  targets: HostActionDef[];
  loading: boolean;
  disabled: boolean;
  onConnect: (action: HostActionDef) => void;
}) {
  const { t } = useTranslation();
  if (loading)
    return (
      <LoadingState
        compact
        label={t("newUi.sidebar.quickConnect.loadingTargets")}
      />
    );
  if (targets.length === 0)
    return (
      <span className="px-1 text-small text-fg-dim">
        {t("newUi.sidebar.quickConnect.noTarget")}
      </span>
    );
  return targets.map((action, index) => (
    <Button
      key={action.id}
      variant={index === 0 ? "primary" : "normal"}
      disabled={disabled}
      onClick={() => onConnect(action)}
    >
      <PluginIcon icon={action.icon} />
      {t("newUi.sidebar.quickConnect.connectToAction", {
        name: t(action.titleKey),
      })}
    </Button>
  ));
}

/**
 * The protocol select, shared with a protocol's own Quick Connect form. It
 * takes the panel's t, since inside that form the hook reads its strings.
 */
function ProtocolRow({
  t,
  form,
  forms,
  request,
  off,
}: {
  t: TranslateFn;
  form: QuickConnectState;
  forms: QuickConnectForm[];
  request?: DesktopConnectRequest;
  off: boolean;
}) {
  const options = [
    {
      value: "ssh",
      label: t("newUi.sidebar.quickConnect.sshProtocol"),
      icon: <TerminalIcon />,
    },
    ...form.protocol.all.map((entry) => ({
      value: entry.id,
      label: t(entry.titleKey),
      icon: <PluginIcon icon={entry.icon} />,
    })),
    ...forms.map((own) => ({
      value: own.id,
      label: own.title(),
      icon: <PluginIcon icon={own.icon} />,
    })),
  ];
  return (
    <FormRow
      label={t("newUi.sidebar.quickConnect.protocolLabel")}
      error={off ? t("connectRequest.protocolOff") : undefined}
    >
      {request ? (
        <Input value={request.protocol.toUpperCase()} readOnly />
      ) : (
        <Select
          value={form.protocol.protocol}
          onValueChange={form.protocol.switchTo}
          options={options}
        />
      )}
    </FormRow>
  );
}

/**
 * Connect to an address without saving a host: every protocol a saved host
 * can use, with the ways to open it as buttons in the action row.
 */
export function QuickConnectPanel({
  onConnect,
  request,
  typed,
  savedHosts = [],
  onRequestDone,
}: QuickConnectPanelProps) {
  const { t } = useTranslation();
  const askedLongEnough = useAskedLongEnough(!!request);
  const form = useQuickConnectForm(request, typed);
  const { host, protocol, login, previewHost } = form;
  const { actions, targets, loading } = useQuickConnectTargets(
    previewHost,
    protocol.missing,
  );
  const isMobile = useIsMobile();
  const forms = useExtensions<QuickConnectForm>(QUICK_CONNECT_POINT).filter(
    (own) => !(own.hideOnPhone && isMobile),
  );
  const OwnForm = forms.find((own) => own.id === protocol.protocol)?.components
    .form;

  const missingField = (protocol.options?.fields ?? []).some(
    (field) => field.required && !protocol.fields[field.key]?.trim(),
  );
  const missingUser = !form.isOther && !login.username;
  const ready =
    !!host.trim() &&
    !missingUser &&
    !missingField &&
    !protocol.missing &&
    askedLongEnough;

  const connect = (action?: HostActionDef) => {
    if (!ready) return;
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
  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter") connect();
  };

  // A plugin still loading is not one that is off.
  const { settled } = usePluginStore();
  const protocolRow = (
    <ProtocolRow
      t={t}
      form={form}
      forms={forms}
      request={request}
      off={protocol.missing && settled}
    />
  );
  if (OwnForm) return <OwnForm protocolRow={protocolRow} />;

  return (
    <FormPage
      actions={
        <>
          <ConnectButtons
            targets={targets}
            loading={loading}
            disabled={!ready}
            onConnect={connect}
          />
          {request && (
            <Button
              disabled={!askedLongEnough}
              onClick={() => {
                requestManage({
                  kind: "host",
                  hostId: null,
                  draft: requestDraft(request, {
                    host,
                    port: protocol.port,
                    username: login.username,
                    domain: form.domain,
                  }),
                });
                onRequestDone?.(false);
              }}
            >
              {t("connectRequest.save")}
            </Button>
          )}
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
            choices={form.choices}
            onChoices={form.setChoices}
            gateway={protocol.fields["gateway-hostname"] ?? ""}
            saved={savedHostsFor(request, savedHosts, actions)}
            ready={askedLongEnough}
            onConnectSaved={(saved, tabType) => {
              onConnect(saved, tabType);
              onRequestDone?.(false);
            }}
          />
        )}
        <QuickConnectAddress
          form={form}
          protocolRow={protocolRow}
          autoFocus={!request && !typed}
          onEnter={onEnter}
        />
        <QuickConnectLogin
          form={form}
          focusPassword={!!typed}
          onEnter={onEnter}
        />
      </SectionColumns>
    </FormPage>
  );
}
