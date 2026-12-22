import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { CopyIcon } from "@/components/icons";
import { ListRowAction } from "@/components/list";
import { copyToClipboard } from "@/lib/clipboard";

/** An address with a copy button. */
export function CopyLine({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 flex-1 truncate font-mono text-small text-fg-dim">
        {value}
      </code>
      <ListRowAction
        label={t("providers.copy")}
        onClick={async () => {
          await copyToClipboard(value);
          toast.success(t("providers.copied"));
        }}
      >
        <CopyIcon />
      </ListRowAction>
    </div>
  );
}
