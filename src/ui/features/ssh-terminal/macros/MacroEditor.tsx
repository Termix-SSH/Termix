import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { FormPage } from "@/components/form-page";
import { ErrorLine } from "@/components/form-row";
import { TextAreaField, TextField } from "@/components/form-fields";
import {
  ListOrderedIcon,
  PlayIcon,
  SquareIcon,
  TerminalIcon,
} from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import { AddStepMenu, StepList } from "./MacroStepList";
import { createStep } from "@/features/ssh-terminal/macros/create-step";
import type { TerminalMacro } from "./terminal-macros";

/**
 * One macro's name, description and steps, in place of the macro list.
 * Save first, then Run, the terminal it runs in, and Delete and Cancel.
 */
export function MacroEditor({
  draft,
  isNew,
  dirty,
  running,
  targetLabel,
  onChange,
  onSave,
  onRun,
  onDelete,
  onCancel,
}: {
  draft: TerminalMacro;
  isNew: boolean;
  /** Unsaved changes; Save stays off for a saved macro without them. */
  dirty: boolean;
  running: boolean;
  targetLabel: string;
  onChange: (next: TerminalMacro) => void;
  onSave: () => Promise<void> | void;
  onRun: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [tried, setTried] = useState(false);
  const nameError =
    tried && !draft.name.trim() ? t("macros.nameRequired") : undefined;
  const addStep = (type: Parameters<typeof createStep>[0]) =>
    onChange({ ...draft, steps: [...draft.steps, createStep(type)] });

  return (
    <FormPage
      title={draft.name || t(isNew ? "macros.create" : "macros.title")}
      subPage
      onCancel={onCancel}
      actions={
        <>
          <Button
            variant="primary"
            disabled={!isNew && !dirty}
            onClick={() => {
              setTried(true);
              void onSave();
            }}
          >
            {t("macros.save")}
          </Button>
          <Button onClick={onRun}>
            {running ? <SquareIcon /> : <PlayIcon />}
            {t(running ? "macros.stop" : "macros.run")}
          </Button>
        </>
      }
      status={
        nameError ? (
          <ErrorLine>{nameError}</ErrorLine>
        ) : (
          <span className="flex min-w-0 items-center gap-1 text-small text-fg-dim">
            <TerminalIcon className="size-icon shrink-0" />
            <span className="truncate">
              {t("macros.target")}: {targetLabel}
            </span>
          </span>
        )
      }
      end={
        <>
          {!isNew && (
            <Button variant="danger" onClick={onDelete}>
              {t("macros.delete")}
            </Button>
          )}
          <Button variant="ghost" onClick={onCancel}>
            {t("macros.cancel")}
          </Button>
        </>
      }
    >
      <SectionCard title={t("macros.details")}>
        <TextField
          label={t("macros.name")}
          value={draft.name}
          placeholder={t("macros.namePlaceholder")}
          error={nameError}
          onChange={(name) => onChange({ ...draft, name })}
        />
        <TextAreaField
          label={t("macros.descriptionLabel")}
          value={draft.description ?? ""}
          placeholder={t("macros.descriptionPlaceholder")}
          onChange={(description) => onChange({ ...draft, description })}
        />
      </SectionCard>
      <SectionCard
        title={t("macros.steps")}
        actions={<AddStepMenu compact onAdd={addStep} />}
      >
        {draft.steps.length === 0 ? (
          <EmptyState
            icon={ListOrderedIcon}
            title={t("macros.noStepsTitle")}
            hint={t("macros.noSteps")}
            action={<AddStepMenu onAdd={addStep} />}
          />
        ) : (
          <StepList
            steps={draft.steps}
            onChange={(steps) => onChange({ ...draft, steps })}
          />
        )}
      </SectionCard>
    </FormPage>
  );
}
