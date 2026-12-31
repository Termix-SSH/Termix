import { useId, useState } from "react";
import { usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SecretBrowser } from "./SecretBrowser";
import { type ReferenceTestResult, type SecretSource } from "./types";
import { apiErrorMessage } from "@/lib/error-message";

/** One login field that holds a reference: typed, pasted or picked. */
export function SecretReferenceField({
  label,
  value,
  saved = false,
  sources,
  onChange,
  onUsername,
}: {
  label: string;
  value: string;
  /** A secret that is not a reference is stored and stays until replaced. */
  saved?: boolean;
  sources: SecretSource[];
  onChange: (reference: string) => void;
  onUsername?: (reference: string) => void;
}) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const id = useId();
  const [browsing, setBrowsing] = useState(false);
  const [testing, setTesting] = useState(false);
  // Kept with what was tested, so an edit drops the old answer.
  const [result, setResult] = useState<
    (ReferenceTestResult & { reference: string }) | null
  >(null);
  const shown = result?.reference === value ? result : null;

  const test = async () => {
    setTesting(true);
    try {
      const { data } = await api.post<ReferenceTestResult>("/test-reference", {
        reference: value.trim(),
      });
      setResult({ ...data, reference: value });
    } catch (error) {
      setResult({
        ok: false,
        status: "connection",
        error: apiErrorMessage(error, t("testFailed")),
        reference: value,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <FormRow
      label={label}
      htmlFor={id}
      hint={
        shown?.ok
          ? t("referenceStatus.found", { source: shown.source })
          : saved && !value
            ? t("editor.savedSecret")
            : undefined
      }
      error={
        shown && !shown.ok
          ? [
              t(`referenceStatus.${shown.status}`, { source: shown.source }),
              shown.error,
            ]
              .filter(Boolean)
              .join(" | ")
          : undefined
      }
    >
      <div className="flex min-w-0 flex-wrap gap-2">
        <Input
          id={id}
          className="min-w-form-label flex-1 font-mono"
          autoComplete="off"
          spellCheck={false}
          placeholder="op://vault/item/field"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {sources.length > 0 && (
          <Button
            aria-expanded={browsing}
            onClick={() => setBrowsing((open) => !open)}
          >
            {t(browsing ? "picker.close" : "picker.open")}
          </Button>
        )}
        <Button
          busy={testing}
          disabled={!value.trim()}
          onClick={() => void test()}
        >
          {t("test")}
        </Button>
      </div>
      {browsing && (
        <SecretBrowser
          sources={sources}
          onUsername={onUsername}
          onPick={(reference) => {
            onChange(reference);
            setBrowsing(false);
          }}
        />
      )}
    </FormRow>
  );
}
