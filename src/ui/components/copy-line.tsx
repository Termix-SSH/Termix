import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { CopyIcon } from "@/components/icons";
import { ListRowAction } from "@/components/list";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

/** An address or a command with a copy button. */
export function CopyLine({
  value,
  wrap = false,
}: {
  value: string;
  /** Shows all of it on more lines instead of cutting it off. */
  wrap?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code
        translate="no"
        className={cn(
          "min-w-0 flex-1 font-mono text-small text-fg-dim",
          wrap ? "break-all" : "truncate",
        )}
      >
        {value}
      </code>
      <ListRowAction
        label={t("common.copy")}
        onClick={async () => {
          await copyToClipboard(value);
          toast.success(t("common.copied"));
        }}
      >
        <CopyIcon />
      </ListRowAction>
    </div>
  );
}
