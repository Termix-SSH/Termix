import React from "react";
import {
  DownloadIcon,
  HistoryIcon,
  MoveToBottomIcon,
  PauseIcon,
  PlayIcon,
  RocketIcon,
  SquareIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { SubPage } from "@/components/sub-page";
import { ActionRow, Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { useSaveCheck } from "@/components/editor-lint/use-save-check";
import { Badge } from "@/components/badge";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import { ConsoleTerminal } from "../components/ConsoleTerminal";
import type { DockerHost, StackAction, StackDetailData } from "../types";
import { ComposeEditor } from "./ComposeEditor";
import { EnvEditor } from "./EnvEditor";
import { StackEvents, type StackEvent } from "./StackEvents";
import { StackLogs } from "./StackLogs";
import { StackServices } from "./StackServices";
import { StackStateBadge } from "./StackStateBadge";
import { useDockerPolling } from "../use-docker-polling";

/** What stops or replaces containers. The removing ones always ask. */
const ASKED = new Set<StackAction>(["stop", "restart", "deploy", "redeploy"]);

const HistoryView = React.lazy(() =>
  import("./HistoryView").then((module) => ({ default: module.HistoryView })),
);

const GitView = React.lazy(() =>
  import("./GitView").then((module) => ({ default: module.GitView })),
);

type DetailTab =
  "overview" | "compose" | "env" | "git" | "logs" | "terminal" | "events";

interface StackDetailProps {
  sessionId: string;
  name: string;
  host: DockerHost;
  onBack: () => void;
  onChanged: () => void;
}

/** One stack: services, compose file, env, events, logs and a shell. */
export function StackDetail({
  sessionId,
  name,
  host,
  onBack,
  onChanged,
}: StackDetailProps): React.ReactElement {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const docker = useDockerApi();
  const { confirm, askFirst } = useCarefulConfirm();
  const saveCheck = useSaveCheck();
  const [data, setData] = React.useState<StackDetailData | null>(null);
  const [tab, setTab] = React.useState<DetailTab>("overview");
  const [compose, setCompose] = React.useState("");
  const [env, setEnv] = React.useState("");
  const [savedCompose, setSavedCompose] = React.useState("");
  const [savedEnv, setSavedEnv] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [events, setEvents] = React.useState<StackEvent[]>([]);
  const eventId = React.useRef(0);
  const servicesRef = React.useRef<Map<string, string> | null>(null);
  const signatureRef = React.useRef("");

  const addEvent = React.useCallback(
    (level: StackEvent["level"], title: string, output?: string) => {
      eventId.current += 1;
      const event = {
        id: eventId.current,
        time: Date.now(),
        level,
        title,
        output,
      };
      setEvents((current) => [event, ...current].slice(0, 200));
    },
    [],
  );
  const [validation, setValidation] = React.useState<{
    valid: boolean;
    output: string;
  } | null>(null);
  const [logService, setLogService] = React.useState("");
  const [terminalService, setTerminalService] = React.useState("");
  const [missing, setMissing] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);

  const dirtyRef = React.useRef(false);
  const dirty = compose !== savedCompose || env !== savedEnv;
  dirtyRef.current = dirty;

  /** Reads the stack again and answers whether its services changed. */
  const load = React.useCallback(
    async (resetDrafts: boolean, quiet = false) => {
      try {
        const next = await docker.getStack(sessionId, name);
        setData(next);
        const states = new Map(next.services.map((s) => [s.service, s.state]));
        const before = servicesRef.current;
        if (before) {
          for (const [service, state] of states) {
            const was = before.get(service);
            if (was !== state) {
              addEvent(
                state === "running" ? "success" : "info",
                t("docker.stacks.eventState", {
                  service,
                  from: was ?? t("docker.stacks.notCreated"),
                  to: state,
                }),
              );
            }
          }
          for (const service of before.keys()) {
            if (!states.has(service)) {
              addEvent("info", t("docker.stacks.eventRemoved", { service }));
            }
          }
        }
        servicesRef.current = states;
        if (resetDrafts || !dirtyRef.current) {
          setCompose(next.compose ?? "");
          setEnv(next.env ?? "");
          setSavedCompose(next.compose ?? "");
          setSavedEnv(next.env ?? "");
        }
        const signature = JSON.stringify(next.services);
        const changed = signature !== signatureRef.current;
        signatureRef.current = signature;
        return changed;
      } catch (error) {
        if ((error as { status?: number }).status === 404) setMissing(true);
        else if (!quiet)
          toast.error(getErrorMessage(error, t("docker.stacks.loadFailed")));
        return false;
      }
    },
    [docker, sessionId, name, t, addEvent],
  );

  React.useEffect(() => {
    setData(null);
    setEvents([]);
    servicesRef.current = null;
    setMissing(false);
    setShowHistory(false);
    setTab("overview");
    void load(true);
  }, [load]);

  const checkDue = data?.git?.checkUpdates === true;
  React.useEffect(() => {
    if (!checkDue) return;
    let cancelled = false;
    docker
      .checkGitStacks(sessionId)
      .then(() => (cancelled ? undefined : load(false)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [checkDue, docker, sessionId, load]);

  useDockerPolling(
    () => load(false, true),
    { minIntervalMs: 5000, maxIntervalMs: 30000, stablePollsPerStep: 3 },
    !!data && !busy,
  );

  const run = async (
    action: StackAction,
    service?: string,
    extra: { removeVolumes?: boolean; removeFiles?: boolean } = {},
  ) => {
    setBusy(service ? `${action}:${service}` : action);
    try {
      const result = await docker.stackAction(sessionId, name, {
        action,
        service,
        ...extra,
      });
      addEvent(
        "success",
        t(`docker.stacks.event.${action}`, { name, service: service ?? name }),
        result.output,
      );
      toast.success(t(`docker.stacks.done.${action}`, { name }));
      if (action === "destroy" && extra.removeFiles) {
        onChanged();
        onBack();
        return;
      }
      await load(false);
      onChanged();
    } catch (error) {
      const message = getErrorMessage(error, t("docker.stacks.actionFailed"));
      addEvent(
        "error",
        t("docker.stacks.eventFailed", {
          action: t(`docker.stacks.event.${action}`, {
            name,
            service: service ?? name,
          }),
        }),
        message,
      );
      toast.error(t("docker.stacks.actionFailed"));
    } finally {
      setBusy(null);
    }
  };

  /** Runs what stops or replaces containers, after asking on a marked host. */
  const runAsked = async (action: StackAction, service?: string) => {
    if (!ASKED.has(action)) return run(action, service);
    const label = t(`careful.${action}`);
    const title = t(`careful.${action}Title`, { name: service ?? name });
    if (await askFirst({ title, confirmLabel: label }))
      await run(action, service);
  };

  const ask = async (action: "down" | "destroy") => {
    const ok = await confirm({
      title: t(`docker.stacks.confirm.${action}`, { name }),
      confirmLabel: t(`docker.stacks.${action}`),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    if (action === "down") return run("down");
    const removeFiles = await confirm({
      title: t("docker.stacks.confirm.deleteFiles", { name }),
      confirmLabel: t("docker.stacks.deleteFiles"),
      cancelLabel: t("docker.stacks.keepFiles"),
    });
    await run("destroy", undefined, { removeVolumes: true, removeFiles });
  };

  const save = async (deployAfter: boolean) => {
    if (
      compose !== savedCompose &&
      !(await saveCheck.ask(data?.composeFile || "compose.yaml", compose))
    )
      return;
    setBusy("save");
    try {
      if (compose !== savedCompose) {
        await docker.saveStackFile(sessionId, name, "compose", compose);
        setSavedCompose(compose);
      }
      if (env !== savedEnv) {
        await docker.saveStackFile(sessionId, name, "env", env);
        setSavedEnv(env);
      }
      toast.success(t("docker.stacks.saved"));
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.saveFailed")));
      setBusy(null);
      return;
    }
    setBusy(null);
    if (deployAfter) await runAsked("deploy");
    else await load(false);
  };

  /** Shows the file that was put back, then offers to deploy it. */
  const restored = async (kind: "compose" | "env") => {
    try {
      const next = await docker.getStack(sessionId, name);
      setData(next);
      if (kind === "compose") {
        setCompose(next.compose ?? "");
        setSavedCompose(next.compose ?? "");
        setValidation(null);
      } else {
        setEnv(next.env ?? "");
        setSavedEnv(next.env ?? "");
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.loadFailed")));
      return;
    }
    const deploy = await confirm({
      title: t("docker.stacks.history.deployNow", { name }),
      confirmLabel: t("docker.stacks.deploy"),
      cancelLabel: t("docker.stacks.history.later"),
    });
    if (deploy) await run("deploy");
  };

  /** New files arrived: show them, then offer to deploy. */
  const pulled = async () => {
    await load(true);
    onChanged();
    const deploy = await confirm({
      title: t("docker.stacks.history.deployNow", { name }),
      confirmLabel: t("docker.stacks.deploy"),
      cancelLabel: t("docker.stacks.history.later"),
    });
    if (deploy) await run("deploy");
  };

  const validate = async () => {
    setBusy("validate");
    try {
      setValidation(await docker.validateStack(sessionId, compose, name));
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.validateFailed")));
    } finally {
      setBusy(null);
    }
  };

  if (missing) {
    return (
      <SubPage onBack={onBack} title={t("docker.stacks.notFound")}>
        {null}
      </SubPage>
    );
  }

  if (showHistory && data) {
    return (
      <React.Suspense fallback={<LoadingState />}>
        <HistoryView
          sessionId={sessionId}
          name={name}
          composeFile={data.composeFile || "compose.yaml"}
          onBack={() => setShowHistory(false)}
          onRestored={(kind) => void restored(kind)}
        />
      </React.Suspense>
    );
  }

  const managed = data?.managed ?? false;
  const tabs: { id: DetailTab; label: string }[] = [
    { id: "overview", label: t("docker.stacks.overview") },
    ...(managed
      ? [
          { id: "compose" as const, label: t("docker.stacks.compose") },
          { id: "env" as const, label: t("docker.stacks.env") },
          ...(data?.git
            ? [{ id: "git" as const, label: t("docker.stacks.git.tab") }]
            : []),
        ]
      : []),
    { id: "events", label: t("docker.stacks.events") },
    { id: "logs", label: t("docker.logs") },
    { id: "terminal", label: t("docker.consoleTab") },
  ];

  const isBusy = busy !== null;
  const services = data?.services ?? [];
  const serviceNames = Array.from(
    new Set([
      ...(data?.declaredServices ?? []),
      ...services.map((item) => item.service),
    ]),
  );
  const runningServices = services.filter((item) => item.state === "running");
  const activeTerminal =
    runningServices.find((item) => item.service === terminalService) ??
    runningServices[0];
  const paused = data?.state === "paused";

  const menu: RowAction[] = [
    {
      id: "restart",
      label: t("docker.restart"),
      icon: <SyncIcon />,
      disabled: isBusy,
      onSelect: () => void runAsked("restart"),
    },
    {
      id: "stop",
      label: t("docker.stop"),
      icon: <SquareIcon />,
      disabled: isBusy,
      onSelect: () => void runAsked("stop"),
    },
    {
      id: paused ? "unpause" : "pause",
      label: paused ? t("docker.resume") : t("docker.pause"),
      icon: paused ? <PlayIcon /> : <PauseIcon />,
      disabled: isBusy,
      onSelect: () => void run(paused ? "unpause" : "pause"),
    },
    {
      id: "redeploy",
      label: t("docker.stacks.redeploy"),
      icon: <RocketIcon />,
      disabled: isBusy,
      onSelect: () => void runAsked("redeploy"),
    },
    {
      id: "pull",
      label: t("docker.stacks.pull"),
      icon: <DownloadIcon />,
      disabled: isBusy,
      onSelect: () => void run("pull"),
    },
    {
      id: "down",
      label: t("docker.stacks.down"),
      icon: <MoveToBottomIcon />,
      disabled: isBusy,
      separator: true,
      onSelect: () => void ask("down"),
    },
    {
      id: "destroy",
      label: t("docker.stacks.destroy"),
      icon: <TrashIcon />,
      danger: true,
      disabled: isBusy,
      onSelect: () => void ask("destroy"),
    },
  ];

  const tabRow = isMobile ? (
    <ToolbarSelect
      label={t("docker.view")}
      value={tab}
      onChange={(next) => setTab(next as DetailTab)}
      options={tabs.map((item) => ({ value: item.id, label: item.label }))}
    />
  ) : (
    <ViewTabs
      className="ms-2"
      label={name}
      value={tab}
      onChange={setTab}
      tabs={tabs}
    />
  );

  const editing = tab === "compose" || tab === "env";
  const historyButton = (
    <Button onClick={() => setShowHistory(true)}>
      <HistoryIcon />
      {t("docker.stacks.history.open")}
    </Button>
  );

  return (
    <SubPage
      onBack={onBack}
      title={name}
      scroll={false}
      status={
        data && (
          <span className="flex items-center gap-1">
            <StackStateBadge state={data.state} />
            {data.git?.updateAvailable && (
              <Badge variant="accent">
                {t("docker.stacks.git.updateAvailable")}
              </Badge>
            )}
          </span>
        )
      }
      actions={
        <>
          <Button
            variant="primary"
            disabled={isBusy}
            busy={busy === "deploy"}
            onClick={() => void runAsked("deploy")}
          >
            {t("docker.stacks.deploy")}
          </Button>
          <RowMenuButton actions={menu} />
        </>
      }
      toolbar={tabRow}
    >
      {!data ? (
        <LoadingState />
      ) : tab === "overview" ? (
        <StackServices
          names={serviceNames}
          services={services}
          busy={busy}
          onRun={(action, service) => void runAsked(action, service)}
          onLogs={(service) => {
            setLogService(service);
            setTab("logs");
          }}
          onConsole={(service) => {
            setTerminalService(service);
            setTab("terminal");
          }}
        />
      ) : editing ? (
        <>
          {tab === "compose" ? (
            <>
              <ActionRow
                end={
                  <>
                    {historyButton}
                    <Button
                      disabled={isBusy}
                      busy={busy === "validate"}
                      onClick={() => void validate()}
                    >
                      {t("docker.stacks.validate")}
                    </Button>
                  </>
                }
              >
                {data.composeFile && (
                  <span className="truncate font-mono text-small text-fg-dim">
                    {data.composeFile}
                  </span>
                )}
              </ActionRow>
              <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
                <ComposeEditor
                  value={compose}
                  placeholder={t("docker.stacks.compose")}
                  onChange={(next) => {
                    setCompose(next);
                    setValidation(null);
                  }}
                  onSave={() => {
                    if (dirty && !isBusy) void save(false);
                  }}
                />
              </Pane>
              {validation && (
                <Pane edge="top" className="h-1/4 shrink-0 overflow-auto">
                  <pre
                    translate="no"
                    className={`whitespace-pre-wrap p-3 font-mono text-small ${
                      validation.valid ? "text-ok" : "text-error"
                    }`}
                  >
                    {validation.valid
                      ? t("docker.stacks.valid")
                      : validation.output || t("docker.stacks.invalid")}
                  </pre>
                </Pane>
              )}
            </>
          ) : (
            <EnvEditor value={env} onChange={setEnv} actions={historyButton} />
          )}
          <Pane
            as="footer"
            edge="top"
            className="flex h-action-row shrink-0 items-center justify-end gap-2 px-3 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
          >
            {dirty && (
              <span className="me-auto text-small text-fg-dim">
                {t("docker.stacks.unsaved")}
              </span>
            )}
            <Button disabled={isBusy} onClick={() => void save(true)}>
              {t("docker.stacks.saveDeploy")}
            </Button>
            <Button
              variant="primary"
              disabled={isBusy || !dirty}
              busy={busy === "save"}
              onClick={() => void save(false)}
            >
              {t("common.save")}
            </Button>
          </Pane>
        </>
      ) : tab === "git" && data.git ? (
        <React.Suspense fallback={<LoadingState />}>
          <GitView
            sessionId={sessionId}
            name={name}
            git={data.git}
            onChanged={() => {
              void load(false);
              onChanged();
            }}
            onPulled={() => void pulled()}
          />
        </React.Suspense>
      ) : tab === "events" ? (
        <StackEvents events={events} onClear={() => setEvents([])} />
      ) : tab === "logs" ? (
        <StackLogs
          sessionId={sessionId}
          name={name}
          services={serviceNames}
          initialService={logService}
        />
      ) : activeTerminal ? (
        <>
          {runningServices.length > 1 && (
            <ActionRow>
              <ToolbarSelect
                label={t("docker.stacks.service")}
                value={activeTerminal.service}
                onChange={setTerminalService}
                options={runningServices.map((item) => ({
                  value: item.service,
                  label: item.service,
                }))}
              />
            </ActionRow>
          )}
          <Pane
            edge={runningServices.length > 1 ? "top" : "none"}
            className="flex min-h-0 flex-1 flex-col"
          >
            <ConsoleTerminal
              key={activeTerminal.id}
              containerId={activeTerminal.id}
              containerName={activeTerminal.service}
              containerState={activeTerminal.state}
              hostConfig={host}
            />
          </Pane>
        </>
      ) : (
        <EmptyState title={t("docker.stacks.noRunning")} />
      )}
    </SubPage>
  );
}
