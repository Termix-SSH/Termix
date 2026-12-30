import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { KeyIcon } from "@/components/icons";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { HostDefaultsContext } from "@/contexts/host-defaults";
import { useConfirm } from "@/components/surface/surface-hooks";
import { HostShareModal } from "@/hosts/HostShareModal";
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
import { useHostTest } from "@/hosts/editor/use-host-test";
import { StartFromTemplate } from "@/hosts/templates/StartFromTemplate";
import { useHostForm, type HostFormState } from "./use-host-form";
import { useCredentialOptions } from "./use-credential-options";
import { ToolSwitchesContext } from "./tool-switch-context";
import { ToolsSection } from "./tool-switches";
import { useToolSwitches } from "@/hosts/editor/use-tool-switches";
import { EditorActions, EditorStatus } from "./EditorActions";
import { EditorNotices } from "./EditorNotices";
import { errorGroup, useRevealError } from "./reveal-error";
import { WhereSection } from "./sections/WhereSection";
import { ExtrasSection } from "./sections/ExtrasSection";
import { LoginSection } from "./sections/LoginSection";
import { coreFields } from "./core-fields";
import { GroupCards, ToolSettings } from "./ToolSettings";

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

/** What sits in the main column, the groups below and the tool switches. */
function useEditorLayout(
  protocols: HostFormState["protocols"],
  {
    ssh,
    defaultsMode,
    sections,
    tools,
  }: {
    ssh: boolean;
    defaultsMode: boolean;
    sections: HostEditorSectionDef[];
    tools: ReturnType<typeof useToolSwitches>;
  },
) {
  const pluginProtocols = useHostProtocols();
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
  return { mainSections, groups, switches };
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

  const { mainSections, groups, switches } = useEditorLayout(protocols, {
    ssh,
    defaultsMode,
    sections,
    tools,
  });
  const [openGroup, setOpenGroup] = useState(() =>
    initialGroup && groups.some((group) => group.id === initialGroup)
      ? initialGroup
      : "",
  );
  const { fields, reveal } = useRevealError();

  const errorCount = Object.keys(state.errors).length;
  const isNew = !host && !defaultsMode;

  const save = async (connect: boolean) => {
    if (errorCount > 0) {
      setShowErrors(true);
      // Some of them are in a group that has to be opened first.
      const group = errorGroup(state.errors);
      if (group) setOpenGroup(group);
      reveal();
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

  const groupCards = (group: EditorGroup) => {
    const core = coreFields(group.id, state, host, hosts);
    const list = group.sections.flatMap((section) => {
      const inMain = mainSections.includes(section);
      if (inMain && !SPLIT_SECTIONS.has(section.id)) return [];
      // Its only setting is the switch already on the main form.
      if (section.id === "tunnels" && switches.has("tunnels.enableTunnel"))
        return [];
      if (section.switchOnly && switches.has(section.switchOnly)) return [];
      return [renderSection(section, { advanced: true, rest: inMain })];
    });
    if (!core && list.length === 0) return null;
    return <GroupCards group={group} core={core} sections={list} />;
  };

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
          actions={
            <EditorActions
              host={host}
              state={state}
              test={test}
              canConnect={canConnect}
              onSave={(connect) => void save(connect)}
            />
          }
          status={
            <EditorStatus
              state={state}
              test={test}
              errorCount={showErrors ? errorCount : 0}
            />
          }
          end={
            // Defaults have nothing to cancel until something changed.
            onCancel && (!defaultsMode || state.dirty) ? (
              <Button
                variant="ghost"
                disabled={state.saving}
                onClick={() => void cancel()}
              >
                {defaultsMode ? t("hostEditor.discard") : t("common.cancel")}
              </Button>
            ) : undefined
          }
          onCancel={onCancel ? () => void cancel() : undefined}
          subPage={subPage}
        >
          {banner}
          <EditorNotices host={host} state={state} />
          <div ref={fields} className="contents">
            <fieldset
              disabled={readOnly}
              className="flex min-w-0 flex-col gap-3"
            >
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
              open={openGroup}
              onOpen={setOpenGroup}
              initialGroup={initialGroup}
              disabled={readOnly}
              render={groupCards}
            />
          </div>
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
