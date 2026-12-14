import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { ErrorLine, FormActions } from "@/components/form-row";
import { AlertIcon, LockIcon, PeopleIcon } from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { ListRow } from "@/components/list-row";
import { FlatSectionsContext } from "@/components/section-card";
import { HostDataItems } from "@/components/data-view/DataSlot";
import { HostDefaultsContext } from "@/lib/host-defaults-context";
import { useConfirm } from "@/components/surface/surface-scope";
import { HostShareModal } from "@/features/classic-layout/sidebar/HostShareModal";
import { useHostPolicy } from "@/features/classic-layout/sidebar/use-host-policy";
import {
  hostEditorToolbarItemsFor,
  useHostEditorToolbarItems,
} from "@/sidebar/host-contributions";
import { useHostEditorSections } from "@/sidebar/HostManagerTabs";
import type { HostDraft } from "@/app-api";
import type { HostDefaultsTarget } from "@/api/host-defaults-api";
import type { SSHHost } from "@/types";
import type { Host } from "@/types/ui-types";
import { canShareHost } from "./host-permissions";
import { editorGroups, type EditorGroup } from "./section-groups";
import { SectionBody } from "./fields";
import { HostTestLine, useHostTest } from "./host-test";
import { useHostForm, type HostFormState } from "./use-host-form";
import { useCredentialOptions } from "./use-credential-options";
import { GeneralSection } from "./sections/GeneralSection";
import { LoginSection } from "./sections/LoginSection";
import {
  NetworkSection,
  SshSessionFields,
  StatusCheckFields,
} from "./sections/NetworkSection";

export interface HostEditViewProps {
  host: Host | null;
  hosts: Host[];
  draft?: HostDraft;
  /** Works on another user's hosts through the admin routes. */
  adminTargetUserId?: string;
  /** Edits a level of host defaults instead of a host. */
  defaultsTarget?: HostDefaultsTarget;
  /** The item to open first, like "login". */
  initialGroup?: string;
  /** Reports unsaved changes, for the close guard. */
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: (saved: SSHHost | null) => void;
  /** Throws away the changes; the page starts the form over. */
  onDiscard?: () => void;
  onEditCredential?: (credentialId: string) => void;
  /** Text above the form, like what a defaults level is. */
  banner?: React.ReactNode;
  /** A form state made by Add host, so More options keeps what was typed. */
  state?: HostFormState;
}

function errorCountOf(state: HostFormState): number {
  return Object.keys(state.errors).length;
}

/** Lines above the form: who owns the host and what is locked. */
function Notices({ host, state }: { host: Host | null; state: HostFormState }) {
  const { t } = useTranslation();
  const policy = useHostPolicy();
  const owner = host?.ownerUsername || "?";
  const lines: { icon: React.ReactNode; text: string }[] = [];
  if (policy.credentialStorage === false)
    lines.push({ icon: <LockIcon />, text: t("admin.credentialStorageOff") });
  if (state.lock) {
    lines.push({
      icon: <LockIcon />,
      text: t("hosts.managedBanner", { plugin: state.lock.pluginName }),
    });
    if (state.lock.note) lines.push({ icon: null, text: state.lock.note });
  } else if (state.isShared) {
    lines.push({
      icon: <PeopleIcon />,
      text: state.sharedCopy
        ? t("hosts.sharing.sharedCopyBanner", { owner })
        : state.readOnly
          ? t("hosts.sharing.viewOnlyBanner", { owner })
          : t("hosts.sharing.sharedEditBanner", { owner }),
    });
  }
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 px-4 pt-4">
      {lines.map((line, index) => (
        <p
          key={index}
          className="flex items-start gap-2 text-normal text-fg-dim [&_svg]:size-icon [&_svg]:shrink-0"
        >
          {line.icon}
          <span className="min-w-0">{line.text}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * Edit host: a list of what can be set at the left, the chosen part at the
 * right, Save pinned at the bottom. Also edits a level of host defaults.
 */
export function HostEditView(props: HostEditViewProps) {
  const own = useHostForm({
    host: props.host,
    draft: props.draft,
    adminTargetUserId: props.adminTargetUserId,
    defaultsTarget: props.defaultsTarget,
  });
  return <HostEditBody {...props} state={props.state ?? own} />;
}

function HostEditBody({
  host,
  hosts,
  adminTargetUserId,
  initialGroup,
  onDirtyChange,
  onSaved,
  onDiscard,
  onEditCredential,
  banner,
  state,
}: HostEditViewProps & { state: HostFormState }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const credentials = useCredentialOptions(adminTargetUserId);
  const sections = useHostEditorSections();
  const toolbarItems = useHostEditorToolbarItems();
  const [shareOpen, setShareOpen] = useState(false);
  const test = useHostTest(state, host ? Number(host.id) : null);
  const [showDetail, setShowDetail] = useState(!!initialGroup);
  const groups = useMemo(
    () =>
      editorGroups(sections, state.protocols, {
        defaultsMode: state.defaultsMode,
        canShare: !!host && canShareHost(host),
      }),
    [sections, state.protocols, state.defaultsMode, host],
  );
  const [groupId, setGroupId] = useState(initialGroup ?? "general");
  const group: EditorGroup | undefined =
    groups.find((item) => item.id === groupId) ?? groups[0];

  useEffect(() => {
    onDirtyChange?.(state.dirty);
  }, [state.dirty, onDirtyChange]);

  const errorGroups = new Set(Object.keys(state.errors).map(() => "general"));
  const errorCount = errorCountOf(state);

  const save = async () => {
    if (state.defaultsMode) {
      if (await state.saveDefaults()) onSaved?.(null);
      return;
    }
    const saved = await state.save();
    if (saved) onSaved?.(saved);
  };

  const discard = async () => {
    const ok = await confirm({
      title: t("common.unsavedChanges"),
      description: t("hosts.unsavedChangesDescription"),
      confirmLabel: t("hosts.discardChanges"),
      cancelLabel: t("hosts.keepEditing"),
    });
    if (ok) onDiscard?.();
  };

  const renderSection = (id: string) => {
    const section = sections.find((item) => item.id === id);
    if (!section) return null;
    const Section = section.component;
    return (
      <Section
        key={id}
        form={state.form}
        setField={
          state.setField as unknown as (key: string, value: unknown) => void
        }
        updateForm={state.updateForm}
        host={host}
        credentials={credentials}
        adminTargetUserId={adminTargetUserId}
        protocols={state.protocols}
        mode={state.defaultsMode ? "defaults" : "host"}
        advanced
      />
    );
  };

  const coreFields = (id: string) => {
    switch (id) {
      case "general":
        return <GeneralSection state={state} hosts={hosts} host={host} />;
      case "login":
        return (
          <LoginSection
            state={state}
            host={host}
            credentials={credentials}
            adminTargetUserId={adminTargetUserId}
            onEditCredential={onEditCredential}
          />
        );
      case "terminal":
        return state.protocols.enableSsh || state.defaultsMode ? (
          <SshSessionFields state={state} />
        ) : null;
      case "stats":
        return <StatusCheckFields state={state} />;
      case "network":
        return <NetworkSection state={state} hosts={hosts} host={host} />;
      case "sharing":
        return (
          <FormActions>
            <Button onClick={() => setShareOpen(true)}>
              {t("hostEditor.shareHost")}
            </Button>
          </FormActions>
        );
      default:
        return null;
    }
  };

  const toolbar =
    host && !state.defaultsMode
      ? hostEditorToolbarItemsFor(toolbarItems, host)
      : [];

  const list = (
    <div role="listbox" aria-label={t("hostEditor.parts")}>
      {groups.map((item) => (
        <ListRow
          key={item.id}
          title={t(item.labelKey, { defaultValue: item.label ?? item.id })}
          selected={item.id === group?.id}
          end={
            errorGroups.has(item.id) ? (
              <AlertIcon
                className="size-icon text-error"
                aria-label={t("hostEditor.hasErrors")}
              />
            ) : undefined
          }
          onSelect={() => {
            setGroupId(item.id);
            setShowDetail(true);
          }}
        />
      ))}
    </div>
  );

  const detail = group ? (
    <FlatSectionsContext.Provider value>
      {banner && <div className="px-4 pt-4">{banner}</div>}
      <Notices host={host} state={state} />
      <fieldset
        disabled={state.readOnly}
        className="min-w-0"
        data-host-editor-group={group.id}
      >
        <SectionBody>
          {coreFields(group.id)}
          {group.sections.map((section) => renderSection(section.id))}
        </SectionBody>
      </fieldset>
    </FlatSectionsContext.Provider>
  ) : null;

  return (
    <HostDefaultsContext.Provider value={state.defaults}>
      <ListDetailLayout
        list={list}
        detail={detail}
        showDetail={showDetail}
        onBack={() => setShowDetail(false)}
        footer={
          <>
            {toolbar.length > 0 && host && (
              <div className="mr-auto flex min-w-0 items-center gap-2">
                <HostDataItems host={host} items={toolbar} />
              </div>
            )}
            {!state.defaultsMode && host && state.protocols.enableSsh && (
              <>
                <HostTestLine result={test.result} className="mr-auto" />
                <Button busy={test.testing} onClick={() => void test.run()}>
                  {t("hostEditor.test.button")}
                </Button>
              </>
            )}
            {errorCount > 0 && (
              <ErrorLine className="mr-auto">
                {t("hostEditor.fixErrors", { count: errorCount })}
              </ErrorLine>
            )}
            {state.dirty && !state.readOnly && (
              <Button
                variant="ghost"
                disabled={state.saving}
                onClick={() => void discard()}
              >
                {t("hostEditor.discard")}
              </Button>
            )}
            {!state.readOnly && (
              <Button
                variant="primary"
                busy={state.saving}
                disabled={errorCount > 0 || !state.dirty}
                onClick={() => void save()}
              >
                {state.defaultsMode ? t("hostDefaults.save") : t("common.save")}
              </Button>
            )}
          </>
        }
      />
      {host && (
        <HostShareModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          host={host}
        />
      )}
    </HostDefaultsContext.Provider>
  );
}
