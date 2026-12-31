import React from "react";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { List, ListGroup, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatDateTime } from "@/lib/format";
import type { GitChange, GitPreview, StackGit } from "../types";

const CodeDiff = React.lazy(() =>
  import("../../file-manager/components/CodeDiff").then((module) => ({
    default: module.CodeDiff,
  })),
);

function ChangeRows({ rows }: { rows: GitChange[] }) {
  const { t } = useTranslation();
  const status = (row: GitChange) => {
    if (row.status === "A" || row.status === "??") {
      return t("docker.stacks.git.added");
    }
    if (row.status === "D") return t("docker.stacks.git.removed");
    return t("docker.stacks.git.modified");
  };
  return rows.map((row) => (
    <ListRow
      key={`${row.status}:${row.path}`}
      title={<span className="font-mono">{row.path}</span>}
      end={<span className="text-small text-fg-dim">{status(row)}</span>}
    />
  ));
}

/** What a pull would bring, and what was changed on the host. */
export function GitChanges({
  git,
  preview,
  edits,
}: {
  git: StackGit;
  preview: GitPreview | null;
  edits: GitChange[];
}): React.ReactElement {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const behind = !!preview && preview.target !== preview.head;
  const commits = behind ? preview.commits : [];
  const files = behind ? preview.files : [];
  const hasEdits = edits.length > 0;
  const changedCompose =
    behind && preview.oldCompose !== preview.newCompose ? preview : null;

  return (
    <>
      {git.mode === "termix" && (
        <p className="px-3 py-2 text-small text-fg-dim">
          {t("docker.stacks.git.byTermix")}
        </p>
      )}
      {preview && !behind && (
        <p className="px-3 py-2 text-small text-ok">
          {t("docker.stacks.git.upToDate", { branch: git.branch })}
        </p>
      )}
      {(commits.length > 0 || files.length > 0 || hasEdits) && (
        <List fill className="flex-none overflow-visible">
          {commits.length > 0 && (
            <ListGroup title={t("docker.stacks.git.commits")}>
              {commits.map((commit) => (
                <ListRow
                  key={commit.id}
                  title={commit.subject}
                  detail={`${commit.id.slice(0, 7)} | ${commit.author} | ${formatDateTime(commit.date)}`}
                />
              ))}
            </ListGroup>
          )}
          {files.length > 0 && (
            <ListGroup title={t("docker.stacks.git.files")}>
              <ChangeRows rows={files} />
            </ListGroup>
          )}
          {hasEdits && (
            <ListGroup title={t("docker.stacks.git.edits")}>
              <p className="px-3 py-2 text-small text-warn">
                {t("docker.stacks.git.editsHint")}
              </p>
              <Pane edge="top">
                <ChangeRows rows={edits} />
              </Pane>
            </ListGroup>
          )}
        </List>
      )}
      {!preview && !hasEdits && (
        <EmptyState
          title={
            git.updateAvailable
              ? t("docker.stacks.git.updateAvailable")
              : t("docker.stacks.git.notChecked")
          }
        />
      )}
      {changedCompose && (
        <div className="flex h-dialog shrink-0 flex-col">
          <p className="px-3 py-2 text-small text-fg-dim">
            {t("docker.stacks.git.compose", { file: git.composePath })}
          </p>
          <Pane edge="top" className="min-h-0 flex-1">
            <React.Suspense fallback={<LoadingState />}>
              <CodeDiff
                fileName={git.composePath}
                original={changedCompose.oldCompose}
                modified={changedCompose.newCompose}
                sideBySide={!isMobile}
                showLineNumbers
              />
            </React.Suspense>
          </Pane>
        </div>
      )}
    </>
  );
}
