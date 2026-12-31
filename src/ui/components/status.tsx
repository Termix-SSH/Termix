import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/badge";
import { type StatusTone, statusTone } from "@/components/status-tone";

const DOT: Record<StatusTone, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  bad: "bg-error",
  info: "bg-accent",
  idle: "bg-hover",
};

const BADGE = {
  ok: "ok",
  warn: "warn",
  bad: "error",
  info: "accent",
  idle: "neutral",
} as const;

/** A small round status light. */
export function StatusDot({
  tone,
  state,
  className,
  title,
}: {
  tone?: StatusTone;
  /** A state word, used when no tone is given. */
  state?: string | null;
  className?: string;
  title?: string;
}) {
  const resolved = tone ?? statusTone(state);
  return (
    <span
      title={title}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn(
        "inline-block size-2 shrink-0 rounded-pill",
        DOT[resolved],
        className,
      )}
    />
  );
}

/**
 * The mark before an unread item's title. Read items keep the space, so
 * titles line up. The word is for screen readers.
 */
export function UnreadDot({ unread }: { unread: boolean }) {
  const { t } = useTranslation();
  if (!unread) return <span aria-hidden className="size-2 shrink-0" />;
  return (
    <>
      <StatusDot tone="info" />
      <span className="sr-only">{t("common.unread")}</span>
    </>
  );
}

/** A state as a small colored badge. The text is the state unless children are given. */
export function StatusBadge({
  tone,
  state,
  className,
  children,
}: {
  tone?: StatusTone;
  state?: string | null;
  className?: string;
  children?: ReactNode;
}) {
  const resolved = tone ?? statusTone(state);
  return (
    <Badge variant={BADGE[resolved]} className={className}>
      {children ?? state}
    </Badge>
  );
}
