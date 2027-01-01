import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { HostDraft, TabProps } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { KeyIcon, ServerIcon } from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { HostDefaultsContext } from "@/contexts/host-defaults";
import {
  MANAGE_REQUEST_EVENT,
  peekManageRequest,
  takeManageRequest,
} from "@/manage/manage-requests";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { useShell, useShellReader } from "@/shell/controller/shell-context";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { useHostProtocols } from "@/registry/host-protocols";
import { useHostEditorSections } from "@/registry/host-editor-sections";
import type { SSHHost } from "@/types";
import { HostTestLine } from "./host-test";
import { useHostTest } from "@/hosts/editor/use-host-test";
import { useHostForm } from "./use-host-form";
import { useCredentialOptions } from "./use-credential-options";
import { useUnsavedGuard } from "@/hosts/editor/use-unsaved-guard";
import { HostEditView } from "./HostEditView";
import { LoginSection } from "./sections/LoginSection";
import { WhereSection } from "./sections/WhereSection";

/**
 * The first host, in the first run: where it is and how to sign in, with
 * the rest left for later. The header and footerStart come from the caller.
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
  const { t } = useTranslation();
  const hosts = useShell((shell) => shell.hosts);
  const state = useHostForm({ host: null });
  const credentials = useCredentialOptions();
  const pluginProtocols = useHostProtocols();
  const sections = useHostEditorSections();
  const test = useHostTest(state, null);
  const [showErrors, setShowErrors] = useState(false);
  const { form, protocols, errors } = state;
  const ssh = protocols.enableSsh;
  const blocked = Object.keys(errors).length > 0;

  const save = async (connect: boolean) => {
    if (blocked) {
      setShowErrors(true);
      return;
    }
    const saved = await state.save();
    if (saved) onSaved(saved, connect);
  };

  // Enter in a text field does what the main button does.
  const onEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    const field = event.target;
    if (event.key !== "Enter" || event.defaultPrevented) return;
    if (event.nativeEvent.isComposing || state.saving) return;
    // Lists that open over the page are not inside, though their keys arrive.
    if (!(field instanceof HTMLInputElement)) return;
    if (!event.currentTarget.contains(field)) return;
    event.preventDefault();
    void save(true);
  };

  // Types other than SSH sign in through their own section.
  const on = pluginProtocols.filter((item) => protocols[item.settingKey]);
  const typeSections = ssh
    ? []
    : sections.filter(
        (section) =>
          section.group === "top" &&
          section.defaults !== "only" &&
          on.some((item) => item.pluginId === section.pluginId) &&
          (!section.visible || section.visible(protocols)),
      );

  return (
    <ShortFormLayout
      header={header}
      footer={
        <>
          {footerStart}
          {ssh && (
            <Button
              busy={test.testing}
              disabled={!form.ip.trim()}
              onClick={() => void test.run()}
            >
              {t("hostEditor.test.button")}
            </Button>
          )}
          <Button busy={state.saving} onClick={() => void save(false)}>
            {t("common.save")}
          </Button>
          <Button
            variant="primary"
            busy={state.saving}
            onClick={() => void save(true)}
          >
            {t("hostEditor.saveAndConnect")}
          </Button>
        </>
      }
    >
      <div className="contents" onKeyDown={onEnter}>
        <HostDefaultsContext.Provider value={state.defaults}>
          <WhereSection
            state={state}
            hosts={hosts.list}
            host={null}
            showErrors={showErrors}
            onChange={test.clear}
            autoFocus
          />
          {ssh ? (
            <SectionCard title={t("hostEditor.signIn")} icon={<KeyIcon />}>
              <LoginSection
                state={state}
                host={null}
                credentials={credentials}
                compact
              />
            </SectionCard>
          ) : (
            typeSections.map((section) => {
              const Section = section.component;
              return (
                <Section
                  key={section.id}
                  form={form}
                  setField={
                    state.setField as unknown as (
                      key: string,
                      value: unknown,
                    ) => void
                  }
                  updateForm={state.updateForm}
                  host={null}
                  credentials={credentials}
                  protocols={protocols}
                  mode="host"
                  advanced={false}
                />
              );
            })
          )}
        </HostDefaultsContext.Provider>
      </div>
      <HostTestLine result={test.result} />
    </ShortFormLayout>
  );
}

function AddHostForm({
  draft,
  tabId,
  onDone,
  onCancel,
}: {
  draft?: HostDraft;
  tabId: string;
  onDone: (saved: SSHHost, connect: boolean) => void;
  onCancel: () => void;
}) {
  const hosts = useShell((shell) => shell.hosts);
  const { setDirty } = useUnsavedGuard(tabId);
  return (
    <HostEditView
      host={null}
      hosts={hosts.list}
      draft={draft}
      canConnect
      onDirtyChange={setDirty}
      onSaved={(saved, connect) => {
        if (!saved) return;
        setDirty(false);
        onDone(saved, connect);
      }}
      onCancel={onCancel}
      cancelAsks={false}
    />
  );
}

/** Add host: the host form, empty or filled from a plugin's draft. */
export function AddHostPage({ tab }: TabProps) {
  const { t } = useTranslation();
  const policy = useHostPolicy();
  const tabs = useShell((shell) => ({
    close: shell.tabs.close,
    open: shell.tabs.open,
    connectHost: shell.tabs.connectHost,
  }));
  const readShell = useShellReader();
  // Read without taking: React may throw a first render away and run it
  // again, which must find the draft still there. The effect takes it.
  const [draft, setDraft] = useState<{ value?: HostDraft; round: number }>(
    () => ({ value: waitingDraft(), round: 0 }),
  );

  // Asked again while open: a plugin's draft starts the form over.
  useEffect(() => {
    const onRequest = () => {
      const request = takeManageRequest<"host">(
        (item) => item.kind === "host" && item.hostId === null,
      );
      const value = request?.draft;
      if (value) {
        setDraft((current) =>
          current.value === value
            ? current
            : { value, round: current.round + 1 },
        );
      }
    };
    onRequest();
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
        // Someone who went on to another page while it saved stays there.
        const inFront = readShell()?.tabs.activeId === tab.id;
        // Close first, so the new tab stays the one in front.
        void tabs.close(tab.id).then(() => {
          if (connect) tabs.connectHost(host);
          else if (inFront) tabs.open(host, "host-overview");
        });
      }}
      onCancel={() => void tabs.close(tab.id)}
    />
  );
}

function waitingDraft(): HostDraft | undefined {
  const request = peekManageRequest();
  return request?.kind === "host" && request.hostId === null
    ? request.draft
    : undefined;
}
