import React from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { HistoryIcon } from "@/components/icons";
import { ActionRow, Pane } from "@/components/pane";
import { useCanChange } from "../can-change";
import { ComposeEditor } from "./ComposeEditor";
import { EnvEditor } from "./EnvEditor";
import type { Stack } from "./use-stack";
import type { StackActions } from "./use-stack-actions";

interface StackEditorProps {
  kind: "compose" | "env";
  stack: Stack;
  actions: StackActions;
  busy: string | null;
  onHistory: () => void;
}

/** The compose or env file of a stack, with saving. */
export function StackEditor({
  kind,
  stack,
  actions,
  busy,
  onHistory,
}: StackEditorProps): React.ReactElement {
  const { t } = useTranslation();
  const canChange = useCanChange();
  const { drafts } = stack;
  const { validation, validate, save, editCompose } = actions;
  const composeFile = stack.data?.composeFile;
  const isBusy = busy !== null;
  const historyButton = (
    <Button onClick={onHistory}>
      <HistoryIcon />
      {t("docker.stacks.history.open")}
    </Button>
  );

  return (
    <>
      {kind === "compose" ? (
        <>
          <ActionRow
            end={
              <>
                {historyButton}
                {canChange && (
                  <Button
                    disabled={isBusy}
                    busy={busy === "validate"}
                    onClick={() => void validate()}
                  >
                    {t("docker.stacks.validate")}
                  </Button>
                )}
              </>
            }
          >
            {composeFile && (
              <span className="truncate font-mono text-small text-fg-dim">
                {composeFile}
              </span>
            )}
          </ActionRow>
          <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
            <ComposeEditor
              value={drafts.compose}
              readOnly={!canChange}
              placeholder={t("docker.stacks.compose")}
              onChange={editCompose}
              onSave={() => {
                if (canChange && drafts.dirty && !isBusy) void save(false);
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
        <EnvEditor
          value={drafts.env}
          onChange={drafts.setEnv}
          actions={historyButton}
        />
      )}
      {canChange && (
        <Pane
          as="footer"
          edge="top"
          className="flex h-action-row shrink-0 items-center justify-end gap-2 px-3 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
        >
          {drafts.dirty && (
            <span className="me-auto text-small text-fg-dim">
              {t("docker.stacks.unsaved")}
            </span>
          )}
          <Button disabled={isBusy} onClick={() => void save(true)}>
            {t("docker.stacks.saveDeploy")}
          </Button>
          <Button
            variant="primary"
            disabled={isBusy || !drafts.dirty}
            busy={busy === "save"}
            onClick={() => void save(false)}
          >
            {t("common.save")}
          </Button>
        </Pane>
      )}
    </>
  );
}
