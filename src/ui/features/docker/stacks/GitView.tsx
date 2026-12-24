import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { FormFooter, FormRow } from "@/components/form-row";
import { GearIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { List, ListGroup, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { formatDateTime } from "@/lib/format";
import { CheckLine } from "../registry/LoginFields";
import { useDockerApi } from "../docker-api";
import type { GitChange, GitPreview, StackGit } from "../types";
import { CredentialSelect } from "./CredentialSelect";
import { credentialKindFor } from "./git-credentials";

const CodeDiff = React.lazy(() =>
  import("../../file-manager/components/CodeDiff").then((module) => ({
    default: module.CodeDiff,
  })),
);

type LocalMode = "block" | "keep" | "discard";

interface GitViewProps {
  sessionId: string;
  name: string;
  git: StackGit;
  /** Something about the stack changed and it should load again. */
  onChanged: () => void;
  /** The files moved to a new commit. */
  onPulled: () => void;
}

/** A Git stack's repository: what a pull would change, and the pull. */
export function GitView({
  sessionId,
  name,
  git,
  onChanged,
  onPulled,
}: GitViewProps): React.ReactElement {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const docker = useDockerApi();
  const confirm = useConfirm();
  const [edits, setEdits] = React.useState<GitChange[] | null>(null);
  const [preview, setPreview] = React.useState<GitPreview | null>(null);
  const [busy, setBusy] = React.useState<"check" | "pull" | null>(null);
  const [settings, setSettings] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    docker
      .stackGit(sessionId, name)
      .then((next) => {
        if (!cancelled) setEdits(next.localEdits);
      })
      .catch((error) => {
        if (cancelled) return;
        setEdits([]);
        toast.error(getErrorMessage(error, t("docker.stacks.git.loadFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [docker, sessionId, name, git.commit, t]);

  const check = async () => {
    setBusy("check");
    try {
      const next = await docker.previewStackGit(sessionId, name);
      setPreview(next);
      setEdits(next.localEdits);
      onChanged();
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.git.checkFailed")));
    } finally {
      setBusy(null);
    }
  };

  const pull = async (local: LocalMode) => {
    if (!preview) return;
    if (local === "discard") {
      const ok = await confirm({
        title: t("docker.stacks.git.confirmDiscard"),
        description: (edits ?? []).map((edit) => edit.path).join(", "),
        confirmLabel: t("docker.stacks.git.discard"),
        cancelLabel: t("common.cancel"),
      });
      if (!ok) return;
    }
    setBusy("pull");
    try {
      await docker.pullStackGit(sessionId, name, {
        target: preview.target,
        local,
      });
      toast.success(t("docker.stacks.git.pulled", { name }));
      setPreview(null);
      onPulled();
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.git.pullFailed")));
      // The files or the branch moved, so look again.
      setPreview(null);
    } finally {
      setBusy(null);
    }
  };

  const behind = !!preview && preview.target !== preview.head;
  const changedCompose = !!preview && preview.oldCompose !== preview.newCompose;
  const hasEdits = (edits?.length ?? 0) > 0;
  const changeRows = (rows: GitChange[]) =>
    rows.map((row) => (
      <ListRow
        key={`${row.status}:${row.path}`}
        title={<span className="font-mono">{row.path}</span>}
        end={
          <span className="text-small text-fg-dim">
            {row.status === "A" || row.status === "??"
              ? t("docker.stacks.git.added")
              : row.status === "D"
                ? t("docker.stacks.git.removed")
                : t("docker.stacks.git.modified")}
          </span>
        }
      />
    ));

  return (
    <>
      <ActionRow
        end={
          <>
            <IconButton
              label={t("docker.stacks.git.settings")}
              onClick={() => setSettings(true)}
            >
              <GearIcon />
            </IconButton>
            <Button
              busy={busy === "check"}
              disabled={busy !== null}
              onClick={() => void check()}
            >
              {t("docker.stacks.git.check")}
            </Button>
          </>
        }
      >
        <span
          className="min-w-0 flex-1 truncate font-mono text-small text-fg-dim"
          title={git.url}
        >
          {git.url} | {git.branch} | {git.commit.slice(0, 7)}
        </span>
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col overflow-auto">
        {edits === null ? (
          <LoadingState />
        ) : (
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
            {((behind && preview.commits.length + preview.files.length > 0) ||
              hasEdits) && (
              <List fill className="flex-none overflow-visible">
                {behind && preview.commits.length > 0 && (
                  <ListGroup title={t("docker.stacks.git.commits")}>
                    {preview.commits.map((commit) => (
                      <ListRow
                        key={commit.id}
                        title={commit.subject}
                        detail={`${commit.id.slice(0, 7)} | ${commit.author} | ${formatDateTime(commit.date)}`}
                      />
                    ))}
                  </ListGroup>
                )}
                {behind && preview.files.length > 0 && (
                  <ListGroup title={t("docker.stacks.git.files")}>
                    {changeRows(preview.files)}
                  </ListGroup>
                )}
                {hasEdits && (
                  <ListGroup title={t("docker.stacks.git.edits")}>
                    <p className="px-3 py-2 text-small text-warn">
                      {t("docker.stacks.git.editsHint")}
                    </p>
                    <Pane edge="top">{changeRows(edits)}</Pane>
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
            {behind && changedCompose && (
              <div className="flex h-dialog shrink-0 flex-col">
                <p className="px-3 py-2 text-small text-fg-dim">
                  {t("docker.stacks.git.compose", { file: git.composePath })}
                </p>
                <Pane edge="top" className="min-h-0 flex-1">
                  <React.Suspense fallback={<LoadingState />}>
                    <CodeDiff
                      fileName={git.composePath}
                      original={preview.oldCompose}
                      modified={preview.newCompose}
                      sideBySide={!isMobile}
                      showLineNumbers
                    />
                  </React.Suspense>
                </Pane>
              </div>
            )}
          </>
        )}
      </Pane>
      {preview && (behind || hasEdits) && (
        <Pane
          as="footer"
          edge="top"
          className="flex h-action-row shrink-0 items-center justify-end gap-2 px-3 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
        >
          {hasEdits && (
            <Button
              disabled={busy !== null}
              onClick={() => void pull("discard")}
            >
              {t("docker.stacks.git.discard")}
            </Button>
          )}
          {behind && (
            <Button
              variant="primary"
              busy={busy === "pull"}
              disabled={busy !== null}
              onClick={() => void pull(hasEdits ? "keep" : "block")}
            >
              {hasEdits
                ? t("docker.stacks.git.keepPull")
                : t("docker.stacks.git.pull")}
            </Button>
          )}
        </Pane>
      )}
      <GitSettings
        open={settings}
        onOpenChange={setSettings}
        sessionId={sessionId}
        name={name}
        git={git}
        onSaved={() => {
          setPreview(null);
          onChanged();
        }}
      />
    </>
  );
}

function GitSettings({
  open,
  onOpenChange,
  sessionId,
  name,
  git,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  name: string;
  git: StackGit;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const id = React.useId();
  const [branch, setBranch] = React.useState(git.branch);
  const [credentialId, setCredentialId] = React.useState("");
  const [checkUpdates, setCheckUpdates] = React.useState(git.checkUpdates);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setBranch(git.branch);
    setCredentialId(git.credentialId ? String(git.credentialId) : "");
    setCheckUpdates(git.checkUpdates);
  }, [open, git.branch, git.credentialId, git.checkUpdates]);

  const save = async () => {
    setSaving(true);
    try {
      const next = credentialId ? Number(credentialId) : null;
      await docker.saveStackGit(sessionId, name, {
        branch: branch.trim(),
        checkUpdates,
        ...(next !== git.credentialId ? { credentialId: next } : {}),
      });
      toast.success(t("docker.stacks.git.saved"));
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.git.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={t("docker.stacks.git.settings")}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSave={() => void save()}
          saveLabel={t("common.save")}
          cancelLabel={t("common.cancel")}
          saving={saving}
          disabled={!branch.trim()}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <FormRow
          label={t("docker.stacks.git.url")}
          hint={t("docker.stacks.git.urlFixed")}
        >
          <span className="truncate font-mono text-small text-fg-dim">
            {git.url}
          </span>
        </FormRow>
        <FormRow label={t("docker.stacks.git.branch")} htmlFor={`${id}-branch`}>
          <Input
            id={`${id}-branch`}
            value={branch}
            spellCheck={false}
            className="font-mono"
            onChange={(event) => setBranch(event.target.value)}
          />
        </FormRow>
        <CredentialSelect
          kind={credentialKindFor(git.url)}
          value={credentialId}
          onChange={setCredentialId}
        />
        <FormRow label="">
          <CheckLine checked={checkUpdates} onChange={setCheckUpdates}>
            {t("docker.stacks.git.autoCheck")}
          </CheckLine>
        </FormRow>
      </div>
    </InlineView>
  );
}
