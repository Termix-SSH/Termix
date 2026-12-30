import React from "react";
import { useTranslation } from "@/app-api";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { RowMenuButton } from "@/components/row-actions";
import { SubPage } from "@/components/sub-page";
import { ToolbarSelect } from "@/components/panel-layout";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCanChange } from "../can-change";
import type { DockerHost, StackDetailData } from "../types";
import { StackEditor } from "./StackEditor";
import { StackEvents } from "./StackEvents";
import { StackLogs } from "./StackLogs";
import { stackMenu } from "./stack-menu";
import { StackServices } from "./StackServices";
import { StackStateBadge } from "./StackStateBadge";
import { StackTerminal } from "./StackTerminal";
import { useStack, type Stack } from "./use-stack";
import { useStackActions, type StackActions } from "./use-stack-actions";

const HistoryView = React.lazy(() =>
  import("./HistoryView").then((module) => ({ default: module.HistoryView })),
);

const GitView = React.lazy(() =>
  import("./GitView").then((module) => ({ default: module.GitView })),
);

type DetailTab =
  "overview" | "compose" | "env" | "git" | "logs" | "terminal" | "events";

/** The files and Git source only show for stacks Termix manages. */
function useTabs(data: StackDetailData | null, canChange: boolean) {
  const { t } = useTranslation();
  const tabs: { id: DetailTab; label: string }[] = [
    { id: "overview", label: t("docker.stacks.overview") },
  ];
  if (data?.managed) {
    tabs.push({ id: "compose", label: t("docker.stacks.compose") });
    if (canChange) {
      tabs.push({ id: "env", label: t("docker.stacks.env") });
      if (data.git) {
        tabs.push({ id: "git", label: t("docker.stacks.git.tab") });
      }
    }
  }
  tabs.push(
    { id: "events", label: t("docker.stacks.events") },
    { id: "logs", label: t("docker.logs") },
    { id: "terminal", label: t("docker.consoleTab") },
  );
  return tabs;
}

interface StackTabProps {
  sessionId: string;
  name: string;
  host: DockerHost;
  tab: DetailTab;
  setTab: (tab: DetailTab) => void;
  stack: Stack;
  actions: StackActions;
  busy: string | null;
  onChanged: () => void;
  onHistory: () => void;
}

/** What the open tab of a stack shows. */
function StackTab({
  sessionId,
  name,
  host,
  tab,
  setTab,
  stack,
  actions,
  busy,
  onChanged,
  onHistory,
}: StackTabProps): React.ReactElement {
  const [logService, setLogService] = React.useState("");
  const [terminalService, setTerminalService] = React.useState("");
  const data = stack.data;
  const services = data?.services ?? [];
  const serviceNames = Array.from(
    new Set([
      ...(data?.declaredServices ?? []),
      ...services.map((item) => item.service),
    ]),
  );

  if (!data) return <LoadingState />;
  if (tab === "overview") {
    return (
      <StackServices
        names={serviceNames}
        services={services}
        busy={busy}
        onRun={(action, service) => void actions.runAsked(action, service)}
        onLogs={(service) => {
          setLogService(service);
          setTab("logs");
        }}
        onConsole={(service) => {
          setTerminalService(service);
          setTab("terminal");
        }}
      />
    );
  }
  if (tab === "compose" || tab === "env") {
    return (
      <StackEditor
        kind={tab}
        stack={stack}
        actions={actions}
        busy={busy}
        onHistory={onHistory}
      />
    );
  }
  if (tab === "git" && data.git) {
    return (
      <React.Suspense fallback={<LoadingState />}>
        <GitView
          sessionId={sessionId}
          name={name}
          git={data.git}
          onChanged={() => {
            void stack.load(false);
            onChanged();
          }}
          onPulled={() => void actions.pulled()}
        />
      </React.Suspense>
    );
  }
  if (tab === "events") {
    return (
      <StackEvents events={stack.log.events} onClear={stack.log.clearEvents} />
    );
  }
  if (tab === "logs") {
    return (
      <StackLogs
        sessionId={sessionId}
        name={name}
        services={serviceNames}
        initialService={logService}
      />
    );
  }
  return (
    <StackTerminal
      services={services}
      selected={terminalService}
      onSelect={setTerminalService}
      host={host}
    />
  );
}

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
  const canChange = useCanChange();
  const [tab, setTab] = React.useState<DetailTab>("overview");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [showHistory, setShowHistory] = React.useState(false);
  const stack = useStack(sessionId, name, busy !== null);
  const actions = useStackActions({
    sessionId,
    name,
    stack,
    busy,
    setBusy,
    onBack,
    onChanged,
  });
  const { data, missing, loadError } = stack;
  const tabs = useTabs(data, canChange);

  React.useEffect(() => {
    setShowHistory(false);
    setTab("overview");
  }, [sessionId, name]);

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
          onRestored={(kind) => void actions.restored(kind)}
        />
      </React.Suspense>
    );
  }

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
  const isBusy = busy !== null;
  // A stack from outside Termix has no compose file here, so it can only start.
  const managed = data?.managed !== false;
  const primary = managed ? "deploy" : "start";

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
        canChange && (
          <>
            <Button
              variant="primary"
              disabled={isBusy}
              busy={busy === primary}
              onClick={() => void actions.runAsked(primary)}
            >
              {managed ? t("docker.stacks.deploy") : t("docker.start")}
            </Button>
            <RowMenuButton
              actions={stackMenu(
                t,
                actions,
                data?.state === "paused",
                isBusy,
                managed,
              )}
            />
          </>
        )
      }
      toolbar={tabRow}
    >
      {!data && loadError ? (
        <EmptyState
          title={loadError}
          action={
            <Button onClick={() => void stack.load(true)}>
              {t("connection.retry")}
            </Button>
          }
        />
      ) : (
        <StackTab
          sessionId={sessionId}
          name={name}
          host={host}
          tab={tab}
          setTab={setTab}
          stack={stack}
          actions={actions}
          busy={busy}
          onChanged={onChanged}
          onHistory={() => setShowHistory(true)}
        />
      )}
    </SubPage>
  );
}
