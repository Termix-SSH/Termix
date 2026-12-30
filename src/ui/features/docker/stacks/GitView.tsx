import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { GearIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-hooks";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import type { GitChange, GitPreview, StackGit } from "../types";
import { GitChanges } from "./GitChanges";
import { GitSettings } from "./GitSettings";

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
  const hasEdits = (edits?.length ?? 0) > 0;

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
          <GitChanges git={git} preview={preview} edits={edits} />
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
