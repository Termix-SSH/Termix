import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { SubPage } from "@/components/sub-page";
import { useBrowserBack } from "@/components/use-sub-page";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { timeAgo } from "@/lib/format";
import { useDockerApi } from "../docker-api";
import type { StackHistory, StackVersion, StackVersionInfo } from "../types";

const CodeDiff = React.lazy(() =>
  import("../../file-manager/components/CodeDiff").then((module) => ({
    default: module.CodeDiff,
  })),
);

interface HistoryViewProps {
  sessionId: string;
  name: string;
  composeFile: string;
  onBack: () => void;
  /** A version was written back to the host. */
  onRestored: (kind: StackVersionInfo["kind"]) => void;
}

/** Earlier versions of a stack's files, compared with the file on the host. */
export function HistoryView({
  sessionId,
  name,
  composeFile,
  onBack,
  onRestored,
}: HistoryViewProps): React.ReactElement {
  const { t, language } = useTranslation();
  const isMobile = useIsMobile();
  const docker = useDockerApi();
  const confirm = useConfirm();
  const [history, setHistory] = React.useState<StackHistory | null>(null);
  const [selected, setSelected] = React.useState<number | null>(null);
  const [version, setVersion] = React.useState<StackVersion | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  const [reload, setReload] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    docker
      .stackHistory(sessionId, name)
      .then((next) => {
        if (cancelled) return;
        setHistory(next);
        // The newest version is usually the file itself, so start below it.
        if (!isMobile) {
          setSelected(
            (current) =>
              current ?? next.versions[1]?.id ?? next.versions[0]?.id ?? null,
          );
        }
      })
      .catch((error) => {
        if (cancelled) return;
        toast.error(
          getErrorMessage(error, t("docker.stacks.history.loadFailed")),
        );
        setHistory({ canEdit: false, versions: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [docker, sessionId, name, reload, isMobile, t]);

  React.useEffect(() => {
    setVersion(null);
    if (selected === null) return;
    let cancelled = false;
    docker
      .stackVersion(sessionId, name, selected)
      .then((next) => {
        if (!cancelled) setVersion(next);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(
            getErrorMessage(error, t("docker.stacks.history.loadFailed")),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [docker, sessionId, name, selected, reload, t]);

  const fileName = (kind: StackVersionInfo["kind"]) =>
    kind === "compose" ? composeFile : ".env";

  const restore = async () => {
    if (!version) return;
    const file = fileName(version.kind);
    const ok = await confirm({
      title: t("docker.stacks.history.confirmRestore", { file }),
      description: t("docker.stacks.history.confirmRestoreHint"),
      confirmLabel: t("docker.stacks.history.restore"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    setRestoring(true);
    try {
      await docker.restoreStackVersion(sessionId, name, version.id);
      toast.success(t("docker.stacks.history.restored", { file }));
      setSelected(null);
      setReload((value) => value + 1);
      onRestored(version.kind);
    } catch (error) {
      toast.error(
        getErrorMessage(error, t("docker.stacks.history.restoreFailed")),
      );
    } finally {
      setRestoring(false);
    }
  };

  // On a phone an open version covers the list, so Back closes it first.
  const phoneDetail = isMobile && selected !== null;
  const closeVersion = () => setSelected(null);
  useBrowserBack(phoneDetail, closeVersion);

  const same = !!version && version.content === version.current;
  const created = history?.versions.find((item) => item.id === selected);
  const when = formatDateTime(created?.createdAt);

  return (
    <SubPage
      onBack={phoneDetail ? closeVersion : onBack}
      title={t("docker.stacks.history.title", { name })}
      scroll={false}
    >
      {!history ? (
        <LoadingState />
      ) : history.versions.length === 0 ? (
        <EmptyState title={t("docker.stacks.history.empty")} />
      ) : (
        <ListDetailLayout
          widerList
          showDetail={selected !== null}
          list={
            <List label={t("docker.stacks.history.versions")} fill>
              {history.versions.map((item) => (
                <ListRow
                  key={item.id}
                  selected={item.id === selected}
                  onSelect={() => setSelected(item.id)}
                  title={timeAgo(item.createdAt, language, "narrow")}
                  detail={
                    item.origin === "host"
                      ? t("docker.stacks.history.onHost")
                      : item.savedBy
                  }
                  badges={
                    <Badge>
                      {item.kind === "compose"
                        ? t("docker.stacks.compose")
                        : t("docker.stacks.env")}
                    </Badge>
                  }
                />
              ))}
            </List>
          }
          detail={
            selected === null ? (
              <EmptyState title={t("docker.stacks.history.pick")} />
            ) : !version ? (
              <LoadingState />
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                <ActionRow
                  end={
                    history.canEdit && (
                      <Button
                        variant="primary"
                        busy={restoring}
                        disabled={restoring || same}
                        onClick={() => void restore()}
                      >
                        {t("docker.stacks.history.restore")}
                      </Button>
                    )
                  }
                >
                  <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
                    {when} |{" "}
                    {same
                      ? t("docker.stacks.history.same")
                      : t("docker.stacks.history.compared", {
                          file: fileName(version.kind),
                        })}
                  </span>
                </ActionRow>
                <Pane edge="top" className="min-h-0 flex-1">
                  <React.Suspense fallback={<LoadingState />}>
                    <CodeDiff
                      fileName={fileName(version.kind)}
                      original={version.content}
                      modified={version.current}
                      sideBySide={!isMobile}
                      showLineNumbers
                    />
                  </React.Suspense>
                </Pane>
              </div>
            )
          }
        />
      )}
    </SubPage>
  );
}
