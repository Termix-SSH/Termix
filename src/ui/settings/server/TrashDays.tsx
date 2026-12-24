import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getTrashSettings, updateTrashSettings } from "@/api/trash-api";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { useConfirm } from "@/components/surface/surface-hooks";
import { SettingRow } from "../parts";

/** How long deleted hosts, credentials and folders can still come back. */
export function TrashDays() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [days, setDays] = React.useState("30");
  const [saved, setSaved] = React.useState<{ days: number; max: number }>({
    days: 30,
    max: 365,
  });
  React.useEffect(() => {
    getTrashSettings()
      .then((settings) => {
        setSaved(settings);
        setDays(String(settings.days));
      })
      .catch(() => {});
  }, []);
  const save = async () => {
    const value = Number(days);
    if (
      !days.trim() ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > saved.max
    ) {
      toast.error(t("settings.data.trashRange", { max: saved.max }));
      return;
    }
    // Fewer days delete what is already older than that, for everyone.
    if (
      value < saved.days &&
      !(await confirm({
        title: t("settings.data.trashLess"),
        description: value
          ? t("settings.data.trashLessHint", { count: value })
          : t("settings.data.trashOffHint"),
        confirmLabel: t("common.save"),
      }))
    )
      return;
    try {
      setSaved(await updateTrashSettings(value));
      toast.success(t("settings.data.trashSaved"));
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };
  return (
    <SettingRow
      id="data.trash"
      label={t("settings.data.trash")}
      hint={t("settings.data.trashHint")}
    >
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={0}
          max={saved.max}
          value={days}
          aria-label={t("settings.data.trash")}
          onChange={(event) => setDays(event.target.value)}
          className="w-auto"
        />
        <span className="text-normal text-fg-dim">
          {t("settings.data.trashDays")}
        </span>
        <Button onClick={() => void save()}>{t("common.save")}</Button>
      </div>
    </SettingRow>
  );
}
