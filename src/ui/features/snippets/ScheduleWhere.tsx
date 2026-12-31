import { useTranslation } from "react-i18next";
import { useHosts } from "@/app-api";
import { ButtonGroup } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import type { ScheduleTarget } from "../../../types/snippets/schedules.js";
import { HostPicker } from "./HostPicker";
import { withParents, type TargetDraft } from "./schedule-draft";

const sorted = (names: string[]) =>
  Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));

/** Which hosts a schedule runs on: picked ones, a folder or a tag. */
export function ScheduleWhere({
  target,
  onChange,
}: {
  target: TargetDraft;
  onChange: (change: Partial<TargetDraft>) => void;
}) {
  const { t } = useTranslation("translation", {
    keyPrefix: "features.snippets",
  });
  const { hosts } = useHosts();
  const folders = sorted(
    hosts.flatMap((host) => (host.folder ? withParents(host.folder) : [])),
  );
  const tags = sorted(hosts.flatMap((host) => host.tags ?? []));

  return (
    <SectionCard title={t("schedule.where")}>
      <FormRow
        label={t("schedule.target")}
        hint={target.type === "hosts" ? undefined : t("schedule.lookup")}
      >
        <ButtonGroup
          label={t("schedule.target")}
          value={target.type}
          onChange={(next) =>
            onChange({ type: next as ScheduleTarget["type"] })
          }
          items={[
            { value: "hosts", label: t("schedule.targetHosts") },
            { value: "folder", label: t("schedule.targetFolder") },
            { value: "tag", label: t("schedule.targetTag") },
          ]}
        />
      </FormRow>
      {target.type === "hosts" && (
        <HostPicker
          label={t("schedule.targetHosts")}
          value={target.hostIds}
          onChange={(hostIds) => onChange({ hostIds })}
        />
      )}
      {target.type === "folder" && (
        <FormRow label={t("schedule.folder")}>
          <Select
            aria-label={t("schedule.folder")}
            value={target.folder}
            onValueChange={(folder) => onChange({ folder })}
            options={folders.map((name) => ({ value: name, label: name }))}
          />
        </FormRow>
      )}
      {target.type === "tag" && (
        <FormRow label={t("schedule.tag")}>
          <Select
            aria-label={t("schedule.tag")}
            value={target.tag}
            onValueChange={(tag) => onChange({ tag })}
            options={tags.map((name) => ({ value: name, label: name }))}
          />
        </FormRow>
      )}
    </SectionCard>
  );
}
