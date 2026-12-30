import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { bulkUpdateSSHHosts } from "@/api/ssh-host-management-api";
import { ActionBandForm } from "@/components/action-band";
import { useShellController } from "@/shell/controller/shell-context";
import type { Host } from "@/types/ui-types";

/** Moving the ticked hosts to a folder, or tagging them, in the band. */
export function useFieldChange() {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  const [change, setChange] = useState<{
    field: "folder" | "tag";
    ids: number[];
  } | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!change || busy) return;
    setBusy(true);
    try {
      const result = await bulkUpdateSSHHosts(
        change.ids,
        change.field === "folder"
          ? { folder: value.trim() }
          : { addTags: [value.trim()] },
      );
      if (result.failed) throw new Error();
      setChange(null);
    } catch {
      toast.error(t("hostsPage.saveFailed"));
    } finally {
      setBusy(false);
      await hosts.reload();
    }
  };

  const start = (field: "folder" | "tag", list: Host[]) => {
    setValue("");
    setChange({ field, ids: list.map((h) => Number(h.id)) });
  };

  const moving = change?.field === "folder";
  const folders = moving
    ? [...new Set(hosts.list.map((h) => h.folder).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b),
      )
    : undefined;
  const band = change && (
    <ActionBandForm
      label={t(moving ? "hostsPage.moveCount" : "hostsPage.addTagCount", {
        count: change.ids.length,
      })}
      placeholder={moving ? t("hostsPage.noFolder") : undefined}
      suggestions={folders}
      value={value}
      onChange={setValue}
      busy={busy}
      canSave={moving || !!value.trim()}
      onSave={() => void save()}
      onCancel={() => setChange(null)}
    />
  );

  return { start, band };
}
