import { useState } from "react";
import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { FormFooter } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { HostChecklist } from "./HostChecklist";
import type { Snippet } from "./types";

/** Pick hosts and start a run of the snippet on all of them. */
export function RunOnHostsForm({
  snippet,
  initialHostIds,
  onCancel,
  onStart,
}: {
  snippet: Snippet;
  initialHostIds: number[];
  onCancel: () => void;
  onStart: (hostIds: number[]) => void;
}) {
  const { t } = useTranslation();
  const [hostIds, setHostIds] = useState<number[]>(initialHostIds);
  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onCancel()}
      title={t("runOnHostsTitle", { name: snippet.name })}
      footer={
        <FormFooter
          onCancel={onCancel}
          onSave={() => onStart(hostIds)}
          disabled={hostIds.length === 0}
          saveLabel={t("runOnHostsStart", { count: hostIds.length })}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-small text-fg-dim">{t("runOnHostsHint")}</p>
        <FormRow label={t("runs.hosts")}>
          <HostChecklist
            label={t("runs.hosts")}
            value={hostIds}
            onChange={setHostIds}
          />
        </FormRow>
      </div>
    </InlineView>
  );
}
