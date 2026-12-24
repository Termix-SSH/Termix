import "@/i18n/parts/own-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { ToolbarSelect } from "@/components/panel-layout";
import {
  CLEAR_AFTER_CHOICES,
  clearAfter,
  setClearAfter,
} from "@/lib/clipboard";
import { SettingRow } from "../parts";

/** How long a copied password stays on this device's clipboard. */
export function CopiedPasswords() {
  const { t } = useTranslation();
  const [seconds, setSeconds] = React.useState(clearAfter);
  const label = t("settings.account.clearClipboard");
  const text = (value: number) =>
    value === 0
      ? t("settings.account.clearNever")
      : value < 60
        ? t("settings.account.clearSeconds", { count: value })
        : t("settings.account.clearMinutes", { count: value / 60 });
  return (
    <SettingRow
      id="account.clearClipboard"
      label={label}
      hint={t(
        window.electronClipboard
          ? "settings.account.clearClipboardHintApp"
          : "settings.account.clearClipboardHint",
      )}
    >
      <ToolbarSelect
        value={String(seconds)}
        label={label}
        options={CLEAR_AFTER_CHOICES.map((value) => ({
          value: String(value),
          label: text(value),
        }))}
        onChange={(value) => {
          setSeconds(Number(value));
          setClearAfter(Number(value));
        }}
      />
    </SettingRow>
  );
}
