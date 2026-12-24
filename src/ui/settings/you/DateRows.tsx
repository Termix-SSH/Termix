import "@/i18n/parts/look-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { ToolbarSelect } from "@/components/panel-layout";
import { zoneOptions } from "@/lib/backup-fields";
import {
  dateFormatPrefs,
  deviceTimeZone,
  formatDateTime,
  setDateFormatPrefs,
} from "@/lib/format";
import type { DateFormatPrefs } from "@/types/date-format";
import { SettingRow } from "../parts";
import { savePrefs } from "../context";

/** Settings > Look, how dates and times are written. */
export function DateRows({ cloud }: { cloud: boolean }) {
  const { t } = useTranslation();
  const prefs = dateFormatPrefs();
  const auto = t("settings.look.automatic");
  const zones = React.useMemo(
    () => zoneOptions(prefs.zone || deviceTimeZone()),
    [prefs.zone],
  );

  // Saving repaints, so the rows read the new pick on the next render.
  const change = (next: Partial<DateFormatPrefs>) => {
    const value = { ...prefs, ...next, seenZone: deviceTimeZone() };
    setDateFormatPrefs(value);
    if (cloud) savePrefs({ dateFormat: JSON.stringify(value) });
  };

  return (
    <>
      <SettingRow
        id="look.hourFormat"
        label={t("settings.look.hourFormat")}
        hint={t("settings.look.datePreview", {
          value: formatDateTime(new Date(), { zone: true }),
        })}
      >
        <ToolbarSelect
          value={prefs.hour}
          label={t("settings.look.hourFormat")}
          options={[
            { value: "auto", label: auto },
            { value: "12", label: t("settings.look.hour12") },
            { value: "24", label: t("settings.look.hour24") },
          ]}
          onChange={(hour) => change({ hour: hour as DateFormatPrefs["hour"] })}
        />
      </SettingRow>
      <SettingRow id="look.dateOrder" label={t("settings.look.dateOrder")}>
        <ToolbarSelect
          value={prefs.order}
          label={t("settings.look.dateOrder")}
          options={[
            { value: "auto", label: auto },
            { value: "dmy", label: t("settings.look.orderDmy") },
            { value: "mdy", label: t("settings.look.orderMdy") },
            { value: "ymd", label: t("settings.look.orderYmd") },
          ]}
          onChange={(order) =>
            change({ order: order as DateFormatPrefs["order"] })
          }
        />
      </SettingRow>
      <SettingRow id="look.timeZone" label={t("settings.look.timeZone")}>
        <ToolbarSelect
          value={prefs.zone || "auto"}
          label={t("settings.look.timeZone")}
          options={[{ value: "auto", label: auto }, ...zones]}
          onChange={(zone) => change({ zone: zone === "auto" ? "" : zone })}
        />
      </SettingRow>
    </>
  );
}
