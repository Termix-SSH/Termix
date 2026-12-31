import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { InfoIcon } from "@/components/icons";

/** One line with a Dismiss button. */
export function GatewayNotice({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="flex min-h-row shrink-0 items-center gap-2 px-3 text-normal text-fg"
    >
      <InfoIcon className="size-icon shrink-0 text-fg-dim" />
      <span className="min-w-0 flex-1">{t("gatewayNotice.message")}</span>
      <Button variant="ghost" onClick={onDismiss}>
        {t("gatewayNotice.dismiss")}
      </Button>
    </div>
  );
}
