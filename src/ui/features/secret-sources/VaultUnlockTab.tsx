import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { NoticePanel } from "@/components/notice-panel";
import { SectionCard } from "@/components/section-card";
import { isPerUserKind } from "./types";
import { useSources } from "./use-sources";
import { VaultUnlock } from "./VaultUnlock";

/**
 * Opened from a connect that needs the person's own vault unlocked first, or
 * from Find anything.
 */
export function VaultUnlockTab() {
  const { t } = useTranslation();
  const { sources, loading, failed, reload } = useSources();
  const [unlocked, setUnlocked] = useState(false);
  const vaults = sources.filter((source) => isPerUserKind(source.kind));

  if (loading) return <LoadingState />;
  if (failed && vaults.length === 0) {
    return (
      <NoticePanel title={t("loadFailed")}>
        <Button onClick={() => void reload()}>{t("common.refresh")}</Button>
      </NoticePanel>
    );
  }
  if (vaults.length === 0) {
    return (
      <NoticePanel title={t("unlock.none")}>{t("unlock.noneHint")}</NoticePanel>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      {unlocked && (
        <p className="text-normal text-fg" role="status">
          {t("unlock.retry")}
        </p>
      )}
      {vaults.map((source) => (
        <SectionCard key={source.id} title={source.name}>
          <span className="min-w-0 break-all text-small text-fg-dim">
            {source.baseUrl}
          </span>
          <VaultUnlock source={source} onUnlocked={() => setUnlocked(true)} />
        </SectionCard>
      ))}
    </div>
  );
}
