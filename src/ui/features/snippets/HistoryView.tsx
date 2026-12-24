import { formatDateTime } from "@/lib/format";
import { lazy, Suspense, useEffect, useState } from "react";
import { Pane } from "@/components/pane";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormRow } from "@/components/form-row";
import { HistoryIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { SubPage } from "@/components/sub-page";
import { apiErrorMessage } from "@/lib/error-message";
import type { SnippetVersion } from "../../../types/snippets/schedules.js";
import type { SnippetsApi } from "./snippets-api";
import type { Snippet } from "./types";
import "@/i18n/parts/snippet-history";

const CodeDiff = lazy(() =>
  import("@/features/file-manager/components/CodeDiff").then((module) => ({
    default: module.CodeDiff,
  })),
);

/** Older versions of one snippet, each compared with what it says now. */
export function HistoryView({
  snippet,
  client,
  canRestore,
  onBack,
  onRestored,
}: {
  snippet: Snippet;
  client: SnippetsApi;
  canRestore: boolean;
  onBack: () => void;
  onRestored: () => Promise<void>;
}) {
  // The part's strings are core's, not in the feature's own namespace.
  const { t } = useTranslation("translation", {
    keyPrefix: "features.snippets",
  });
  const [versions, setVersions] = useState<SnippetVersion[] | null>(null);
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    client.listVersions(snippet.id).then(
      (result) => !gone && setVersions(result.versions ?? []),
      (err) => !gone && setError(apiErrorMessage(err, t("loadFailed"))),
    );
    return () => {
      gone = true;
    };
    // The list only changes when the snippet does.
  }, [client, snippet.id, snippet.content, snippet.description, t]);

  const picked =
    versions?.find((version) => version.id === pickedId) ?? versions?.[0];

  async function restore() {
    if (!picked || busy) return;
    setBusy(true);
    try {
      await client.restoreVersion(snippet.id, picked.id, snippet.editVersion);
      toast.success(t("history.restored"));
      await onRestored();
      onBack();
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response
        ?.status;
      if (status === 409) {
        await onRestored();
        setError(t("history.changed"));
      } else {
        setError(apiErrorMessage(err, t("loadFailed")));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <SubPage
      onBack={onBack}
      title={t("history.title")}
      status={snippet.name}
      scroll={false}
      actions={
        canRestore && picked ? (
          <Button variant="primary" busy={busy} onClick={() => void restore()}>
            {t("history.restore")}
          </Button>
        ) : undefined
      }
    >
      {error && <ErrorLine className="p-3">{error}</ErrorLine>}
      {!versions ? (
        !error && <LoadingState label={t("loading")} />
      ) : !picked ? (
        <EmptyState
          icon={HistoryIcon}
          title={t("history.empty")}
          hint={t("history.emptyHint")}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          <FormRow label={t("history.version")}>
            <Select
              aria-label={t("history.version")}
              value={String(picked.id)}
              onValueChange={(next) => setPickedId(Number(next))}
              options={versions.map((version) => ({
                value: String(version.id),
                label: t("history.option", {
                  date: formatDateTime(version.changedAt),
                  user: version.changedBy,
                }),
              }))}
            />
          </FormRow>
          {(picked.description ?? "") !== (snippet.description ?? "") && (
            <p className="text-normal text-fg-dim">
              {t("history.description")}:{" "}
              {picked.description || t("history.noDescription")}
            </p>
          )}
          <p className="text-small text-fg-dim">
            {picked.content === snippet.content
              ? t("history.same")
              : t("history.compare")}
          </p>
          <Pane edge="top" className="-mx-3 -mb-3 flex-1 overflow-hidden">
            <Suspense fallback={<LoadingState label={t("loading")} />}>
              <CodeDiff
                fileName="snippet.sh"
                original={picked.content}
                modified={snippet.content}
                sideBySide={false}
                showLineNumbers
              />
            </Suspense>
          </Pane>
        </div>
      )}
    </SubPage>
  );
}
