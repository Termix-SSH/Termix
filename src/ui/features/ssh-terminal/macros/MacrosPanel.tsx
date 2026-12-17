import { StepList } from "./MacroStepList";
import { id } from "./macro-id";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSettings, useTranslation, type PanelProps } from "@/app-api";
import {
  CodeIcon,
  LinkExternalIcon,
  PlayIcon,
  SlidersIcon,
  SquareIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/panel-layout";
import {
  FormFooter,
  ListBadge,
  ListRow,
  ListRowAction,
  PanelList,
} from "@/components/list-kit";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { TextAreaField, TextField } from "@/components/form-fields";
import { PanelToolbar as Toolbar } from "@/components/panel-layout";
import {
  MacroTimeoutError,
  mergeLocalMacros,
  sanitizeTerminalMacros,
  runTerminalMacro,
  type TerminalMacro,
} from "./terminal-macros";
import {
  getInputHandle,
  inputSessionsSnapshot,
  subscribeInputSessions,
} from "../session-registry";
import { docsUrl } from "../docs";
import { useOpenSettingsPage, rowActionProps } from "../panel-settings";

import { kit } from "@/components/kit-looks";
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "";
}

/**
 * Macros: a saved series of steps typed into the terminal the user is
 * working in, waiting for and branching on what the server sends back.
 * They are the user's own setting, so they follow them to every browser.
 */
export function MacrosPanel({
  targetTab,
  active,
  setEditing,
}: Pick<PanelProps, "targetTab" | "active"> &
  Partial<Pick<PanelProps, "setEditing">>) {
  const { t } = useTranslation();
  const settings = useSettings("user");
  const [draft, setDraft] = useState<TerminalMacro | null>(null);
  const [search, setSearch] = useState("");
  const openSettingsPage = useOpenSettingsPage();
  const alwaysShowActions = settings.values.macrosAlwaysShowActions === true;
  const editing = draft !== null;
  useEffect(() => {
    if (active) setEditing?.(editing);
  }, [active, editing, setEditing]);
  useEffect(() => () => setEditing?.(false), [setEditing]);
  const [dirty, setDirty] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TerminalMacro | null>(
    null,
  );
  const [pendingRun, setPendingRun] = useState<TerminalMacro | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const confirmedRef = useRef<Set<string>>(new Set());
  const movedLocalRef = useRef(false);
  // The panel runs in its own frame, so it also lists the tabs' sessions.
  const sessions = useSyncExternalStore(
    subscribeInputSessions,
    inputSessionsSnapshot,
  );

  const macros = useMemo(
    () => sanitizeTerminalMacros(settings.values.macros),
    [settings.values.macros],
  );
  const { save: saveSettings } = settings;

  useEffect(() => () => abortRef.current?.abort(), []);

  // Macros a browser kept before 2.9.0 move into the setting once.
  useEffect(() => {
    if (!settings.loaded || movedLocalRef.current) return;
    movedLocalRef.current = true;
    const merged = mergeLocalMacros(macros);
    if (!merged) return;
    saveSettings({ macros: merged.macros })
      .then(merged.clear)
      .catch(() => toast.error(t("macros.saveFailed")));
  }, [settings.loaded, macros, saveSettings, t]);

  const target = useMemo(
    () =>
      sessions.find((session) => session.id === targetTab?.id) ?? sessions[0],
    [sessions, targetTab?.id],
  );

  const updateDraft = useCallback((next: TerminalMacro) => {
    setDraft(next);
    setDirty(true);
  }, []);

  const createMacro = () => {
    const now = new Date().toISOString();
    setDraft({
      id: id(),
      name: "",
      description: "",
      steps: [],
      createdAt: now,
      updatedAt: now,
    });
    setDirty(true);
  };

  const persist = async (next: TerminalMacro[]) => {
    await saveSettings({ macros: next });
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      toast.error(t("macros.nameRequired"));
      return;
    }
    const saved: TerminalMacro = {
      ...draft,
      name: draft.name.trim(),
      updatedAt: new Date().toISOString(),
    };
    try {
      await persist(
        macros.some((macro) => macro.id === saved.id)
          ? macros.map((macro) => (macro.id === saved.id ? saved : macro))
          : [...macros, saved],
      );
      setDraft(saved);
      setDirty(false);
      toast.success(t("macros.saved"));
    } catch (error) {
      toast.error(getErrorMessage(error) || t("macros.saveFailed"));
    }
  };

  const confirm = useConfirm();
  useEffect(() => {
    if (!pendingDelete) return;
    void confirm({
      title: t("macros.deleteTitle"),
      description: t("macros.deleteBody", { name: pendingDelete.name }),
      confirmLabel: t("macros.delete"),
    }).then((ok) => {
      if (ok) void confirmDelete();
      else setPendingDelete(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDelete]);
  useEffect(() => {
    if (!pendingRun) return;
    const macro = pendingRun;
    void confirm({
      title: t("macros.confirmRunTitle"),
      description: t("macros.confirmRunBody", {
        name: macro.name,
        host: targetLabel,
      }),
      confirmLabel: t("macros.confirmRunAction"),
      destructive: false,
    }).then((ok) => {
      setPendingRun(null);
      if (ok) {
        confirmedRef.current.add(macro.id);
        void execute(macro);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRun]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const next = macros.filter((macro) => macro.id !== pendingDelete.id);
    try {
      await persist(next);
      if (draft?.id === pendingDelete.id) {
        setDraft(null);
        setDirty(false);
      }
      toast.success(t("macros.deleted"));
    } catch (error) {
      toast.error(getErrorMessage(error) || t("macros.saveFailed"));
    } finally {
      setPendingDelete(null);
    }
  };

  const execute = useCallback(
    async (macro: TerminalMacro) => {
      const terminal = target ? getInputHandle(target.id) : null;
      if (!terminal?.sendInput || !terminal.subscribeOutput) {
        toast.error(t("macros.needTerminal"));
        return;
      }
      // One run at a time, so Stop always reaches the one running.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setRunningId(macro.id);
      try {
        await runTerminalMacro(
          macro,
          { send: terminal.sendInput, subscribe: terminal.subscribeOutput },
          { signal: controller.signal },
        );
        toast.success(t("macros.completed"));
      } catch (error) {
        if (error instanceof MacroTimeoutError) {
          toast.error(t("macros.timedOut", { pattern: error.pattern }));
        } else if (!(
          error instanceof DOMException && error.name === "AbortError"
        )) {
          toast.error(getErrorMessage(error) || t("macros.failed"));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setRunningId(null);
        }
      }
    },
    [target, t],
  );

  const requestRun = (macro: TerminalMacro) => {
    if (!target || !getInputHandle(target.id)?.sendInput) {
      toast.error(t("macros.needTerminal"));
      return;
    }
    if (confirmedRef.current.has(macro.id)) {
      void execute(macro);
      return;
    }
    setPendingRun(macro);
  };

  const targetLabel = target?.label ?? t("macros.noTerminal");

  const query = search.trim().toLowerCase();
  const shown = macros.filter((macro) =>
    [macro.name, macro.description ?? ""]
      .join(" ")
      .toLowerCase()
      .includes(query),
  );
  const closeDraft = () => {
    setDraft(null);
    setDirty(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("macros.search")}
        onAdd={createMacro}
        addLabel={t("macros.create")}
        below={
          <div className="flex min-w-0 items-center gap-1 text-small text-fg-dim">
            <TerminalIcon className="size-3 shrink-0" />
            <span className="truncate">
              {t("macros.target")}: {targetLabel}
            </span>
          </div>
        }
      >
        <Button
          variant="outline"
          size="icon"
          onClick={() => openSettingsPage()}
          title={t("macros.settingsTitle")}
          aria-label={t("macros.settingsTitle")}
        >
          <SlidersIcon className="size-icon" />
        </Button>
        <Button variant="outline" size="icon" asChild>
          <a
            href={docsUrl("macros")}
            target="_blank"
            rel="noreferrer"
            title={t("hosts.docsLink")}
            aria-label={t("hosts.docsLink")}
          >
            <LinkExternalIcon className="size-icon" />
          </a>
        </Button>
      </Toolbar>

      <PanelList
        empty={
          <EmptyState
            icon={CodeIcon}
            title={t(macros.length === 0 ? "macros.empty" : "macros.noMatches")}
            hint={macros.length === 0 ? t("macros.emptyHint") : undefined}
          />
        }
      >
        {shown.map((macro, index) => {
          const isRunning = runningId === macro.id;
          return (
            <ListRow
              key={macro.id}
              stripe={index}
              tone={isRunning ? "success" : "brand"}
              icon={<CodeIcon />}
              title={macro.name}
              meta={
                <Facts>
                  {macro.description ? <span>{macro.description}</span> : null}
                  <span>
                    {t("macros.stepCount", { count: macro.steps.length })}
                  </span>
                </Facts>
              }
              onClick={() => {
                setDraft(structuredClone(macro));
                setDirty(false);
              }}
              trailing={
                isRunning ? (
                  <ListBadge tone="success">{t("macros.running")}</ListBadge>
                ) : undefined
              }
              {...rowActionProps(
                alwaysShowActions,
                <>
                  <ListRowAction
                    label={isRunning ? t("macros.stop") : t("macros.run")}
                    tone="brand"
                    onClick={() =>
                      isRunning ? abortRef.current?.abort() : requestRun(macro)
                    }
                  >
                    {isRunning ? <SquareIcon /> : <PlayIcon />}
                  </ListRowAction>
                  <ListRowAction
                    label={t("macros.delete")}
                    tone="destructive"
                    onClick={() => setPendingDelete(macro)}
                  >
                    <TrashIcon />
                  </ListRowAction>
                </>,
              )}
            />
          );
        })}
      </PanelList>

      <InlineView
        open={!!draft}
        onOpenChange={(open) => !open && closeDraft()}
        icon={<CodeIcon className="size-4" />}
        title={draft?.name || t("macros.title")}
        status={targetLabel}
        footer={
          draft && (
            <FormFooter
              dirty={dirty}
              onDelete={() => setPendingDelete(draft)}
              deleteLabel={t("macros.delete")}
              onCancel={closeDraft}
              onSave={() => void save()}
              saveLabel={t("macros.save")}
              extra={
                <Button
                  variant="outline"
                  onClick={() =>
                    runningId === draft.id
                      ? abortRef.current?.abort()
                      : requestRun(draft)
                  }
                >
                  {runningId === draft.id ? (
                    <>
                      <SquareIcon className="size-3" />
                      {t("macros.stop")}
                    </>
                  ) : (
                    <>
                      <PlayIcon className="size-3" />
                      {t("macros.run")}
                    </>
                  )}
                </Button>
              }
            />
          )
        }
      >
        {draft && (
          <>
            <TextField
              label={t("macros.name")}
              value={draft.name}
              placeholder={t("macros.namePlaceholder")}
              onChange={(name) => updateDraft({ ...draft, name })}
            />
            <TextAreaField
              label={t("macros.descriptionLabel")}
              value={draft.description ?? ""}
              placeholder={t("macros.descriptionPlaceholder")}
              onChange={(description) => updateDraft({ ...draft, description })}
            />
            {draft.steps.length === 0 && (
              <div
                className={`px-3 py-4 text-center text-small text-fg-dim ${kit.dropBox}`}
              >
                {t("macros.noSteps")}
              </div>
            )}
            <StepList
              steps={draft.steps}
              onChange={(steps) => updateDraft({ ...draft, steps })}
            />
          </>
        )}
      </InlineView>
    </div>
  );
}
