import type { StatusTone } from "@/components/status-tone";
import React from "react";
import { useTranslation } from "@/app-api";
import { StatusBadge } from "@/components/status";
import { containerStateLabel } from "@/features/docker/containers/state-label";

/** A container or service state as a pill, with the same words everywhere. */
export function ContainerStateBadge({
  state,
  tone,
  title,
  children,
}: {
  state: string;
  tone?: StatusTone;
  title?: string;
  children?: React.ReactNode;
}): React.ReactElement {
  const { t } = useTranslation();
  return (
    <span title={title} className="inline-flex">
      <StatusBadge state={state} tone={tone}>
        {children ?? containerStateLabel(state, t)}
      </StatusBadge>
    </span>
  );
}
