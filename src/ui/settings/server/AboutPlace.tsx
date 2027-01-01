import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { ToolbarSelect } from "@/components/panel-layout";
import { Switch } from "@/components/switch";
import { APP_VERSION } from "@/lib/app-version";
import { reportCoreIssueUrl } from "@/lib/issue-url";
import { getLogLevel, updateLogLevel } from "@/api/settings-api";
import { forgetVersionInfo } from "@/api/system-status-api";
import { isElectron } from "@/lib/electron";
import { openBugReport } from "@/shell/report-bug";
import { savePrefs, useSettings } from "../context";
import { Advanced, Block, PlaceBody, SettingRow } from "../parts";

const LEVELS = ["debug", "info", "warn", "error"] as const;

function LogLevel() {
  const { t } = useTranslation();
  const [level, setLevel] = React.useState<string | null>(null);
  React.useEffect(() => {
    getLogLevel()
      .then((answer) => setLevel(answer.level))
      .catch(() => setLevel("info"));
  }, []);
  const set = async (next: string) => {
    const before = level;
    setLevel(next);
    try {
      await updateLogLevel(next);
    } catch {
      setLevel(before);
      toast.error(t("admin.logLevelUpdateFailed"));
    }
  };
  return (
    <SettingRow
      id="about.logLevel"
      label={t("admin.logLevel")}
      hint={t("settings.about.logLevelHint")}
    >
      <ToolbarSelect
        label={t("admin.logLevel")}
        value={level ?? "info"}
        disabled={!level}
        onChange={(next) => void set(next)}
        options={LEVELS.map((value) => ({
          value,
          label: t(`settings.about.level.${value}`),
        }))}
      />
    </SettingRow>
  );
}

function UpdateCheck() {
  const { t } = useTranslation();
  const { userPrefs } = useSettings();
  const [off, setOff] = React.useState(
    () => localStorage.getItem("disableUpdateCheck") === "true",
  );
  const set = (next: boolean) => {
    setOff(next);
    localStorage.setItem("disableUpdateCheck", String(next));
    forgetVersionInfo();
    // The desktop app's own check reads the account, not this browser.
    if (userPrefs?.storageMode === "cloud" || isElectron())
      savePrefs({ disableUpdateCheck: next });
  };
  return (
    <SettingRow
      id="about.updateCheck"
      label={t("settings.about.updateCheck")}
      hint={t("settings.about.updateCheckHint")}
    >
      <Switch checked={off} onCheckedChange={set} />
    </SettingRow>
  );
}

/** Settings > About: the version, a bug report and diagnostics. */
export default function AboutPlace() {
  const { t } = useTranslation();
  const { isAdmin } = useSettings();
  return (
    <PlaceBody>
      <Block title={t("settings.place.about")}>
        <SettingRow id="about.version" label={t("settings.about.version")}>
          <span className="text-normal">
            {APP_VERSION ? `v${APP_VERSION}` : "-"}
          </span>
        </SettingRow>
        <SettingRow
          id="about.reportBug"
          label={t("dashboard.reportBug")}
          hint={t("settings.about.reportBugHint")}
        >
          <Button asChild>
            <a
              href={reportCoreIssueUrl(APP_VERSION)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.preventDefault();
                openBugReport();
              }}
            >
              {t("dashboard.reportBug")}
            </a>
          </Button>
        </SettingRow>
        {isAdmin && (
          <SettingRow
            id="about.diagnostics"
            label={t("settings.diagnostics")}
            hint={t("settings.about.diagnosticsHint")}
          >
            <Button onClick={openBugReport}>
              {t("settings.about.openDiagnostics")}
            </Button>
          </SettingRow>
        )}
        <Advanced>
          <UpdateCheck />
          {isAdmin && <LogLevel />}
        </Advanced>
      </Block>
    </PlaceBody>
  );
}
