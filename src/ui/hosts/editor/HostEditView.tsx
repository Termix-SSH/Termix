import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, SectionHeading } from "@/components/form-row";
import {
  ArrowSwitchIcon,
  ContainerIcon,
  DeviceDesktopIcon,
  FileDirectoryIcon,
  GearIcon,
  GlobeIcon,
  KeyIcon,
  LockIcon,
  PeopleIcon,
  PulseIcon,
  SlidersIcon,
  TerminalIcon,
} from "@/components/icons";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { CardIconContext } from "@/components/card-icon-context";
import { TabStrip } from "@/components/tab-strip";
import { HostDataItems } from "@/components/data-view/DataSlot";
import { HostDefaultsContext } from "@/contexts/host-defaults";
import { useConfirm } from "@/components/surface/surface-hooks";
import { HostShareModal } from "@/hosts/HostShareModal";
import { useHostPolicy } from "@/hosts/use-host-policy";
import {
  hostEditorToolbarItemsFor,
  useHostEditorToolbarItems,
} from "@/registry/host-contributions";
import { useHostProtocols } from "@/registry/host-protocols";
import {
  useHostEditorSections,
  type HostEditorSectionDef,
} from "@/registry/host-editor-sections";
import type { HostDraft } from "@/app-api";
import type { HostDefaultsTarget } from "@/api/host-defaults-api";
import type { SSHHost } from "@/types";
import type { Host } from "@/types/ui-types";
import { canShareHost } from "./host-permissions";
import { editorGroups, type EditorGroup } from "./section-groups";
import { HostTestLine } from "./host-test";
import { useHostTest } from "@/hosts/editor/use-host-test";
import { StartFromTemplate } from "@/hosts/templates/StartFromTemplate";
import { useHostForm, type HostFormState } from "./use-host-form";
import { useCredentialOptions } from "./use-credential-options";
import { ToolSwitchesContext } from "./tool-switch-context";
import { ToolsSection } from "./tool-switches";
import { useToolSwitches } from "@/hosts/editor/use-tool-switches";
import { WhereSection } from "./sections/WhereSection";
import { ExtrasSection } from "./sections/ExtrasSection";
import { LoginSection } from "./sections/LoginSection";
import {
  NetworkSection,
  SshSessionFields,
  StatusCheckFields,
} from "./sections/NetworkSection";

const HostConflict = lazy(() => import("./HostConflict"));

export interface HostEditViewProps {
  host: Host | null;
  hosts: Host[];
  draft?: HostDraft;
  /** Works on another user's hosts through the admin routes. */
  adminTargetUserId?: string;
  /** Edits a level of host defaults instead of a host. */
  defaultsTarget?: HostDefaultsTarget;
  /** The settings group to open first, like "docker". */
  initialGroup?: string;
  /** Reports unsaved changes, for the close guard. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Saved; connect is true for Save and connect. */
  onSaved?: (saved: SSHHost | null, connect: boolean) => void;
  /** Shows Save and connect. */
  canConnect?: boolean;
  /** Cancel at the right of the action row. */
  onCancel?: () => void;
  /** Cancel asks first when there are changes. Off when the tab asks. */
  cancelAsks?: boolean;
  /** Opened over a list in the same tab: Escape and back cancel. */
  subPage?: boolean;
  title?: string;
  onEditCredential?: (credentialId: string) => void;
  /** Text above the form, like what a defaults level is. */
  banner?: React.ReactNode;
  /** A form state made by the caller. */
  state?: HostFormState;
}

// Remote desktop sections can leave out the part the main column shows.
const SPLIT_SECTIONS = new Set([
  "rdp",
  "vnc",
  "ard",
  "rustdesk",
  "moonlight",
  "telnet",
]);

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
    <div className="flex flex-col gap-1">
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
 * Add and edit host, one form: the action row on top, where the host is
 * and how to sign in at the left, tools and extras at the right, and every
 * other setting under a tool's button below. Also edits host defaults.
 */
export function HostEditView(props: HostEditViewProps) {
  const own = useHostForm({
    host: props.host,
    draft: props.draft,
    adminTargetUserId: props.adminTargetUserId,
    defaultsTarget: props.defaultsTarget,
  });
  const state = props.state ?? own;
  // A template is the user's own, so not for another user's host.
  const canStartFrom =
    !props.host && !props.defaultsTarget && !props.adminTargetUserId;
  return (
    <HostEditBody
      {...props}
      state={state}
      banner={canStartFrom ? <StartFromTemplate state={state} /> : props.banner}
    />
  );
}

function HostEditBody({
  host,
  hosts,
  adminTargetUserId,
  initialGroup,
  onDirtyChange,
  onSaved,
  canConnect = false,
  onCancel,
  cancelAsks = true,
  subPage = false,
  title,
  onEditCredential,
  banner,
  state,
}: HostEditViewProps & { state: HostFormState }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const credentials = useCredentialOptions(adminTargetUserId);
  const sections = useHostEditorSections();
  const pluginProtocols = useHostProtocols();
  const toolbarItems = useHostEditorToolbarItems();
  const tools = useToolSwitches();
  const [shareOpen, setShareOpen] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const test = useHostTest(state, host ? Number(host.id) : null);
  const { protocols, defaultsMode, readOnly } = state;
  const ssh = defaultsMode || protocols.enableSsh;
  const canShare = !!host && !defaultsMode && canShareHost(host);

  useEffect(() => {
    onDirtyChange?.(state.dirty);
  }, [state.dirty, onDirtyChange]);

  // Without SSH, the first other type's connection and login go up top.
  const mainSections = useMemo(() => {
    if (ssh) return [];
    const on = pluginProtocols.filter((item) => protocols[item.settingKey]);
    return sections.filter(
      (section) =>
        section.group === "top" &&
        section.defaults !== "only" &&
        on.some((item) => item.pluginId === section.pluginId) &&
        (!section.visible || section.visible(protocols)),
    );
  }, [ssh, pluginProtocols, protocols, sections]);

  const groups = useMemo(
    () =>
      editorGroups(sections, protocols, { defaultsMode }).filter(
        (group) => !["general", "login", "sharing"].includes(group.id),
      ),
    [sections, protocols, defaultsMode],
  );
  const switches = useMemo(
    () => new Set(tools.map((tool) => `${tool.pluginId}.${tool.key}`)),
    [tools],
  );

  const errorCount = Object.keys(state.errors).length;
  const isNew = !host && !defaultsMode;

  const save = async (connect: boolean) => {
    if (errorCount > 0) {
      setShowErrors(true);
      return;
    }
    if (defaultsMode) {
      if (await state.saveDefaults()) onSaved?.(null, false);
      return;
    }
    const saved = await state.save();
    if (saved) onSaved?.(saved, connect);
  };

  const cancel = async () => {
    if (cancelAsks && state.dirty) {
      const ok = await confirm({
        title: t("common.unsavedChanges"),
        description: t("hosts.unsavedChangesDescription"),
        confirmLabel: t("hosts.discardChanges"),
        cancelLabel: t("hosts.keepEditing"),
      });
      if (!ok) return;
    }
    onCancel?.();
  };

  const renderSection = (
    section: HostEditorSectionDef,
    part: { advanced: boolean; rest?: boolean },
  ) => {
    const Section = section.component;
    return (
      <Section
        key={section.id}
        form={state.form}
        setField={
          state.setField as unknown as (key: string, value: unknown) => void
        }
        updateForm={state.updateForm}
        host={host}
        credentials={credentials}
        adminTargetUserId={adminTargetUserId}
        protocols={protocols}
        mode={defaultsMode ? "defaults" : "host"}
        advanced={part.advanced}
        part={part.rest ? "rest" : "all"}
      />
    );
  };

  const toolbar =
    host && !defaultsMode ? hostEditorToolbarItemsFor(toolbarItems, host) : [];
  const testable = !defaultsMode && protocols.enableSsh;
  const saveDisabled = !isNew && !state.dirty;

  const actions = readOnly ? (
    toolbar.length > 0 && host && <HostDataItems host={host} items={toolbar} />
  ) : (
    <>
      {canConnect && !defaultsMode && (
        <Button
          variant="primary"
          busy={state.saving}
          disabled={saveDisabled}
          onClick={() => void save(true)}
        >
          {t("hostEditor.saveAndConnect")}
        </Button>
      )}
      <Button
        variant={canConnect && !defaultsMode ? "normal" : "primary"}
        busy={state.saving}
        disabled={saveDisabled}
        onClick={() => void save(false)}
      >
        {defaultsMode ? t("hostDefaults.save") : t("common.save")}
      </Button>
      {testable && (
        <Button
          busy={test.testing}
          disabled={!state.form.ip.trim()}
          onClick={() => void test.run()}
        >
          {t("hostEditor.test.button")}
        </Button>
      )}
      {toolbar.length > 0 && host && (
        <HostDataItems host={host} items={toolbar} />
      )}
    </>
  );

  const status = (
    <>
      {testable && <HostTestLine result={test.result} />}
      {showErrors && errorCount > 0 && (
        <ErrorLine>
          {t("hostEditor.fixErrors", { count: errorCount })}
        </ErrorLine>
      )}
    </>
  );

  // Defaults have nothing to cancel until something changed.
  const cancelShown = !!onCancel && (!defaultsMode || state.dirty);
  const end = cancelShown ? (
    <Button
      variant="ghost"
      disabled={state.saving}
      onClick={() => void cancel()}
    >
      {defaultsMode ? t("hostEditor.discard") : t("common.cancel")}
    </Button>
  ) : undefined;

  const signIn = ssh ? (
    <SectionCard title={t("hostEditor.signIn")} icon={<KeyIcon />}>
      <LoginSection
        state={state}
        host={host}
        credentials={credentials}
        adminTargetUserId={adminTargetUserId}
        onEditCredential={onEditCredential}
      />
    </SectionCard>
  ) : (
    mainSections.map((section) => renderSection(section, { advanced: false }))
  );

  return (
    <HostDefaultsContext.Provider value={state.defaults}>
      <ToolSwitchesContext.Provider value={switches}>
        <FormPage
          title={title}
          actions={actions}
          status={status}
          end={end}
          onCancel={onCancel ? () => void cancel() : undefined}
          subPage={subPage}
        >
          {banner}
          <Notices host={host} state={state} />
          <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-3">
            <SectionColumns
              side={
                <>
                  <ToolsSection state={state} tools={tools} />
                  <ExtrasSection
                    state={state}
                    hosts={hosts}
                    host={host}
                    onShare={canShare ? () => setShareOpen(true) : undefined}
                  />
                </>
              }
            >
              <WhereSection
                state={state}
                hosts={hosts}
                host={host}
                showErrors={showErrors}
                onChange={test.clear}
                autoFocus={isNew}
              />
              {signIn}
            </SectionColumns>
          </fieldset>
          <ToolSettings
            groups={groups}
            disabled={readOnly}
            initialGroup={initialGroup}
            render={(group) => {
              const own = coreFields(group.id, state, host, hosts);
              const list = group.sections.flatMap((section) => {
                const inMain = mainSections.includes(section);
                if (inMain && !SPLIT_SECTIONS.has(section.id)) return [];
                // Its only setting is the switch already on the main form.
                if (
                  section.id === "tunnels" &&
                  switches.has("tunnels.enableTunnel")
                )
                  return [];
                if (section.switchOnly && switches.has(section.switchOnly))
                  return [];
                return [
                  renderSection(section, { advanced: true, rest: inMain }),
                ];
              });
              if (!own && list.length === 0) return null;
              const GroupIcon = GROUP_ICONS[group.id] ?? SlidersIcon;
              return (
                <CardIconContext.Provider value={<GroupIcon />}>
                  {own && (
                    <SectionCard
                      title={t(group.labelKey, {
                        defaultValue: group.label ?? group.id,
                      })}
                    >
                      {own}
                    </SectionCard>
                  )}
                  {list}
                </CardIconContext.Provider>
              );
            }}
          />
        </FormPage>
        {state.conflict && (
          <Suspense fallback={null}>
            <HostConflict
              question={state.conflict}
              hosts={hosts}
              credentials={credentials}
            />
          </Suspense>
        )}
        {host && (
          <HostShareModal
            open={shareOpen}
            onClose={() => setShareOpen(false)}
            host={host}
          />
        )}
      </ToolSwitchesContext.Provider>
    </HostDefaultsContext.Provider>
  );
}

/** The header icon of a group's cards when a card names none. */
const GROUP_ICONS: Record<string, React.ComponentType> = {
  general: GearIcon,
  login: KeyIcon,
  terminal: TerminalIcon,
  files: FileDirectoryIcon,
  remote: DeviceDesktopIcon,
  docker: ContainerIcon,
  stats: PulseIcon,
  tunnels: ArrowSwitchIcon,
  network: GlobeIcon,
  sharing: PeopleIcon,
};

/** Core rows of a settings group, the ones no registered section owns. */
function coreFields(
  id: string,
  state: HostFormState,
  host: Host | null,
  hosts: Host[],
): React.ReactNode {
  const ssh = state.defaultsMode || state.protocols.enableSsh;
  switch (id) {
    case "terminal":
      return ssh ? <SshSessionFields state={state} /> : null;
    case "stats":
      return <StatusCheckFields state={state} />;
    case "network":
      return <NetworkSection state={state} host={host} hosts={hosts} />;
    default:
      return null;
  }
}

/**
 * More settings: one button per tool. A button opens that tool's cards in
 * place under the buttons; pressing it again closes them.
 */
function ToolSettings({
  groups,
  initialGroup,
  disabled,
  render,
}: {
  groups: EditorGroup[];
  initialGroup?: string;
  /** View only: the buttons still open, the fields inside can't change. */
  disabled: boolean;
  render: (group: EditorGroup) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() =>
    initialGroup && groups.some((group) => group.id === initialGroup)
      ? initialGroup
      : "",
  );
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && open === initialGroup) ref.current?.scrollIntoView();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the group the caller opened scrolls into view
  }, []);
  const shown = groups.filter((group) => render(group) !== null);
  if (shown.length === 0) return null;
  const current = shown.find((group) => group.id === open);
  return (
    <div ref={ref} className="flex flex-col gap-3">
      <SectionHeading title={t("hostEditor.moreSettings")} />
      <TabStrip
        tabs={shown.map((group) => ({
          id: group.id,
          label: t(group.labelKey, { defaultValue: group.label ?? group.id }),
        }))}
        activeTab={current?.id ?? ""}
        onTabChange={(id) => setOpen((now) => (now === id ? "" : id))}
      />
      {current && (
        <fieldset
          disabled={disabled}
          className="flex min-w-0 flex-col gap-3"
          data-host-editor-group={current.id}
        >
          {render(current)}
        </fieldset>
      )}
    </div>
  );
}
