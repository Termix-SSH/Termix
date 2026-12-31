import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { DeviceCameraVideoIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";

/** What the table shows while it has no rows. */
export function RecordingsEmpty({
  status,
  filtered,
  onRetry,
}: {
  status: "loading" | "ready" | "failed";
  filtered: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (status === "loading") return <LoadingState />;
  if (status === "failed") {
    return (
      <EmptyState
        icon={DeviceCameraVideoIcon}
        title={t("list.loadFailed")}
        action={<Button onClick={onRetry}>{t("list.retry")}</Button>}
      />
    );
  }
  return (
    <EmptyState
      icon={DeviceCameraVideoIcon}
      title={t(filtered ? "list.noMatches" : "list.empty")}
      hint={filtered ? undefined : t("list.emptyHint")}
    />
  );
}
