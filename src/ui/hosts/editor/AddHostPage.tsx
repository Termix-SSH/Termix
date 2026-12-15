import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { HostDraft, TabProps } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { FormRow } from "@/components/form-row";
import { ServerIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { FlatSectionsContext } from "@/components/section-card";
import { HostDefaultsContext } from "@/lib/host-defaults-context";
import {
  MANAGE_REQUEST_EVENT,
  takeManageRequest,
} from "@/manage/manage-requests";
import { useHostPolicy } from "@/features/classic-layout/sidebar/use-host-policy";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { useHostProtocols } from "@/sidebar/host-protocols";
import { useHostEditorSections } from "@/sidebar/HostManagerTabs";
import type { SSHHost } from "@/types";
import { HostTestLine, useHostTest } from "./host-test";
import { parsePastedAddress } from "./parse-address";
import { useHostForm, type HostFormState } from "./use-host-form";
import { useCredentialOptions } from "./use-credential-options";
import { useUnsavedGuard } from "./HostEditPage";
import { HostEditView } from "./HostEditView";
import { Choice, NumberInput } from "./fields";
import { LoginSection } from "./sections/LoginSection";

/** Which single type the short form is for, from the types that are on. */
function chosenType(protocols: Record<string, boolean>): string {
  if (protocols.enableSsh) return "enableSsh";
  return Object.keys(protocols).find((key) => protocols[key]) ?? "enableSsh";
}

function ShortForm({
  state,
  onMore,
  onSaved,
  header,
  footerStart,
}: {
  state: HostFormState;
  /** Without it there is no More options button. */
  onMore?: () => void;
  onSaved: (saved: SSHHost, connect: boolean) => void;
  header?: ReactNode;
  /** Buttons at the left of the footer, like Skip in the first run. */
  footerStart?: ReactNode;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const credentials = useCredentialOptions();
  const pluginProtocols = useHostProtocols();
  const sections = useHostEditorSections();
  const { form, setField, updateForm, protocols, errors } = state;
  const test = useHostTest(state, null);
  const type = chosenType(protocols);
  const ssh = type === "enableSsh";
  const protocol = pluginProtocols.find((item) => item.settingKey === type);

  const pickType = (key: string) => {
    for (const other of Object.keys(protocols)) {
      if (other !== key && protocols[other]) state.setProtocol(other, false);
    }
    state.setProtocol(key, true);
    test.clear();
  };

  // Another type's port lives in its plugin's host settings.
  const portValue = ssh
    ? form.sshPort
    : protocol?.portKey
      ? Number(
          form.pluginSettings?.[protocol.pluginId]?.[protocol.portKey] ??
            protocol.defaultPort,
        )
      : null;
  const setPort = (port: number) => {
    if (ssh) setField("sshPort", port);
    else if (protocol?.portKey) {
      const { pluginId, portKey } = protocol;
      updateForm((current) => {
        const settings = (current.pluginSettings ?? {}) as Record<
          string,
          Record<string, unknown>
        >;
        return {
          pluginSettings: {
            ...settings,
            [pluginId]: { ...(settings[pluginId] ?? {}), [portKey]: port },
          },
        };
      });
    }
  };

  const onAddress = (value: string) => {
    test.clear();
    const parsed = parsePastedAddress(value);
    if (!parsed) {
      setField("ip", value);
      return;
    }
    updateForm(() => ({
      ip: parsed.ip,
      ...(parsed.port ? { sshPort: parsed.port } : {}),
      ...(parsed.username ? { username: parsed.username } : {}),
    }));
    if (!ssh) pickType("enableSsh");
  };

  const save = async (connect: boolean) => {
    const saved = await state.save();
    if (saved) onSaved(saved, connect);
  };

  // Types other than SSH log in through their own section.
  const typeSections = ssh
    ? []
    : sections.filter(
        (section) =>
          section.group === "top" &&
          section.pluginId === protocol?.pluginId &&
          section.defaults !== "only" &&
          (!section.visible || section.visible(protocols)),
      );
  const blocked = Object.keys(errors).length > 0 || !form.ip.trim();

  return (
    <ShortFormLayout
      header={header}
      footer={
        <>
          {footerStart}
          {onMore && (
            <Button variant="ghost" className="mr-auto" onClick={onMore}>
              {t("manage.moreOptions")}
            </Button>
          )}
          {ssh && (
            <Button
              busy={test.testing}
              disabled={!form.ip.trim()}
              onClick={() => void test.run()}
            >
              {t("hostEditor.test.button")}
            </Button>
          )}
          <Button
            busy={state.saving}
            disabled={blocked}
            onClick={() => void save(false)}
          >
            {t("common.save")}
          </Button>
          <Button
            variant="primary"
            busy={state.saving}
            disabled={blocked}
            onClick={() => void save(true)}
          >
            {t("hostEditor.saveAndConnect")}
          </Button>
        </>
      }
    >
      <FormRow label={t("hostEditor.type")}>
        <Choice
          label={t("hostEditor.type")}
          value={type}
          onChange={pickType}
          options={[
            { value: "enableSsh", label: t("hosts.tabSsh") },
            ...pluginProtocols.map((item) => ({
              value: item.settingKey,
              label: t(item.titleKey),
            })),
          ]}
        />
      </FormRow>
      <FormRow
        label={t("hosts.addressIp")}
        htmlFor={`${ids}-ip`}
        hint={t("hostEditor.addressHint")}
        error={errors.ip && form.ip ? t(errors.ip) : undefined}
      >
        <Input
          id={`${ids}-ip`}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={t("placeholders.hostAddress")}
          value={form.ip}
          onChange={(event) => onAddress(event.target.value)}
        />
      </FormRow>
      {portValue !== null && (
        <FormRow
          label={t("hostEditor.port")}
          htmlFor={`${ids}-port`}
          error={ssh && errors.sshPort ? t(errors.sshPort) : undefined}
        >
          <NumberInput
            id={`${ids}-port`}
            value={portValue}
            onChange={setPort}
          />
        </FormRow>
      )}
      <FormRow label={t("hostEditor.nameOptional")} htmlFor={`${ids}-name`}>
        <Input
          id={`${ids}-name`}
          placeholder={form.ip || t("placeholders.hostName")}
          value={form.name}
          onChange={(event) => setField("name", event.target.value)}
        />
      </FormRow>
      <HostDefaultsContext.Provider value={state.defaults}>
        <FlatSectionsContext.Provider value>
          {ssh ? (
            <LoginSection
              state={state}
              host={null}
              credentials={credentials}
              compact
            />
          ) : (
            typeSections.map((section) => {
              const Section = section.component;
              return (
                <Section
                  key={section.id}
                  form={form}
                  setField={
                    setField as unknown as (key: string, value: unknown) => void
                  }
                  updateForm={updateForm}
                  host={null}
                  credentials={credentials}
                  protocols={protocols}
                  mode="host"
                  advanced={false}
                />
              );
            })
          )}
        </FlatSectionsContext.Provider>
      </HostDefaultsContext.Provider>
      <HostTestLine result={test.result} />
    </ShortFormLayout>
  );
}

function AddHostForm({
  draft,
  tabId,
  onDone,
}: {
  draft?: HostDraft;
  tabId: string;
  onDone: (saved: SSHHost, connect: boolean) => void;
}) {
  const { hosts } = useShellController();
  const state = useHostForm({ host: null, draft });
  const [more, setMore] = useState(false);
  const { setDirty } = useUnsavedGuard(tabId);
  useEffect(() => setDirty(state.dirty), [state.dirty, setDirty]);
  if (more) {
    return (
      <HostEditView
        host={null}
        hosts={hosts.list}
        state={state}
        onSaved={(saved) => {
          if (!saved) return;
          setDirty(false);
          onDone(saved, false);
        }}
        onDiscard={() => setMore(false)}
      />
    );
  }
  return (
    <ShortForm
      state={state}
      onMore={() => setMore(true)}
      onSaved={(saved, connect) => {
        setDirty(false);
        onDone(saved, connect);
      }}
    />
  );
}

/**
 * The short add host form alone, for the first run: no tab, no More
 * options. The header and footerStart come from the caller.
 */
export function FirstHostForm({
  header,
  footerStart,
  onSaved,
}: {
  header: ReactNode;
  footerStart: ReactNode;
  onSaved: (saved: SSHHost, connect: boolean) => void;
}) {
  const state = useHostForm({ host: null });
  return (
    <ShortForm
      state={state}
      header={header}
      footerStart={footerStart}
      onSaved={onSaved}
    />
  );
}

/** Add host: a short form, with More options for everything else. */
export function AddHostPage({ tab }: TabProps) {
  const { t } = useTranslation();
  const policy = useHostPolicy();
  const { tabs } = useShellController();
  const [draft, setDraft] = useState<{ value?: HostDraft; round: number }>(
    () => ({ value: takeDraft(), round: 0 }),
  );

  // Asked again while open: a plugin's draft starts the form over.
  useEffect(() => {
    const onRequest = () => {
      const request = takeManageRequest<"host">(
        (item) => item.kind === "host" && item.hostId === null,
      );
      if (request?.draft) {
        setDraft((current) => ({
          value: request.draft,
          round: current.round + 1,
        }));
      }
    };
    window.addEventListener(MANAGE_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(MANAGE_REQUEST_EVENT, onRequest);
  }, []);

  if (!policy.manualCreate) {
    return (
      <EmptyState
        icon={ServerIcon}
        title={t("hosts.addBlocked", { plugin: policy.blockedBy ?? "" })}
      />
    );
  }
  return (
    <AddHostForm
      key={draft.round}
      draft={draft.value}
      tabId={tab.id}
      onDone={(saved, connect) => {
        const host = sshHostToHost({ ...saved, status: "unknown" });
        // Close first, so the new tab stays the one in front.
        void tabs.close(tab.id).then(() => {
          if (connect) tabs.connectHost(host);
          else tabs.open(host, "host-overview");
        });
      }}
    />
  );
}

function takeDraft(): HostDraft | undefined {
  const request = takeManageRequest<"host">(
    (item) => item.kind === "host" && item.hostId === null,
  );
  return request?.draft;
}
