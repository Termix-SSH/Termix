import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/badge";
import { statusTone } from "@/components/status-tone";

export type StatusTone = "ok" | "warn" | "bad" | "info" | "idle";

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
  pulse = false,
  className,
  title,
}: {
  tone?: StatusTone;
  /** A state word, used when no tone is given. */
  state?: string | null;
  pulse?: boolean;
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
        pulse && "",
        className,
      )}
    />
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
