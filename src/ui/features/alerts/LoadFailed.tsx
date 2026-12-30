import type { ComponentType } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";

/** A list that could not be read says why, so it does not look empty. */
export function LoadFailed({
  icon,
  error,
  onRetry,
}: {
  icon: ComponentType<{ className?: string }>;
  error: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={icon}
      title={error}
      action={<Button onClick={onRetry}>{t("actions.retry")}</Button>}
    />
  );
}
