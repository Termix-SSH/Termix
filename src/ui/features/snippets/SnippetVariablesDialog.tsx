import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { InlineView, PanePrompt } from "@/components/surface/surface-scope";
import { useSurfaceKind } from "@/components/surface/surface-hooks.js";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import {
  extractSnippetInputs,
  resolveSnippetContent,
  type SnippetHostContext,
} from "../../../types/snippets/variables.js";

/** Enough of a snippet to fill in its inputs. */
interface VariablesDialogSnippet {
  name: string;
  content: string;
}

/**
 * Shown before running a snippet that contains $INPUT_n placeholders:
 * collects a value per placeholder and previews the fully resolved command
 * (host vars and inputs) before handing the result back to the caller.
 */
export function SnippetVariablesDialog({
  snippet,
  host,
  onCancel,
  onConfirm,
}: {
  snippet: VariablesDialogSnippet;
  host: SnippetHostContext | null;
  onCancel: () => void;
  onConfirm: (
    resolvedContent: string,
    inputValues: Record<string, string>,
  ) => void;
}) {
  const { t } = useTranslation();
  const surface = useSurfaceKind();
  const inputs = useMemo(
    () => extractSnippetInputs(snippet.content),
    [snippet.content],
  );
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setValues({});
  }, [snippet]);

  const preview = resolveSnippetContent(snippet.content, host, values);

  const fields = (
    <div className="flex flex-col gap-3">
      {inputs.map((input) => (
        <FormRow
          key={input.key}
          label={input.label}
          htmlFor={`snippet-input-${input.key}`}
        >
          <Input
            id={`snippet-input-${input.key}`}
            autoFocus={inputs[0]?.key === input.key}
            value={values[input.key] ?? ""}
            onChange={(e) =>
              setValues((prev) => ({
                ...prev,
                [input.key]: e.target.value,
              }))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") onConfirm(preview, values);
            }}
          />
        </FormRow>
      ))}
      <FormRow label={t("variablesPreviewLabel")}>
        <code
          translate="no"
          className="min-w-0 whitespace-pre-wrap break-all font-mono text-small text-fg-dim"
        >
          {preview}
        </code>
      </FormRow>
    </div>
  );

  const actions = (
    <>
      <Button variant="ghost" onClick={onCancel}>
        {t("cancel")}
      </Button>
      <Button variant="primary" onClick={() => onConfirm(preview, values)}>
        {t("variablesConfirmButton")}
      </Button>
    </>
  );

  const title = t("variablesDialogTitle", { name: snippet.name });

  // Started from a panel, the prompt takes over the panel. Started from a
  // keybinding or the palette, it is a card over the app.
  if (surface) {
    return (
      <InlineView
        open
        onOpenChange={(open) => !open && onCancel()}
        title={title}
        footer={<div className="ms-auto flex gap-2">{actions}</div>}
      >
        <div className="flex flex-col gap-3 p-4">
          <p className="text-small text-fg-dim">
            {t("variablesDialogDescription")}
          </p>
          {fields}
        </div>
      </InlineView>
    );
  }

  return (
    <div className="fixed inset-0 z-[150]">
      <PanePrompt
        open
        title={title}
        description={t("variablesDialogDescription")}
        onCancel={onCancel}
        actions={actions}
      >
        {fields}
      </PanePrompt>
    </div>
  );
}
