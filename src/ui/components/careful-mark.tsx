import { useTranslation } from "react-i18next";
import { useIsCareful, type HostId } from "@/lib/careful-hosts";
import { cn } from "@/lib/utils";
import { AlertIcon } from "./icons";

/** Says a host is marked "Be careful", the same everywhere it is named. */
export function CarefulMark({
  host,
  className,
}: {
  host: { id: HostId } | null | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!useIsCareful(host?.id)) return null;
  return (
    <span
      data-careful=""
      title={t("careful.setting")}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-small text-warn",
        className,
      )}
    >
      <AlertIcon aria-hidden className="size-3!" />
      {t("careful.mark")}
    </span>
  );
}

/** A line of warning text with its icon. */
export function WarningLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1 text-normal text-warn">
      <AlertIcon aria-hidden className="size-icon shrink-0" />
      <span className="min-w-0 break-words text-fg">{children}</span>
    </p>
  );
}
