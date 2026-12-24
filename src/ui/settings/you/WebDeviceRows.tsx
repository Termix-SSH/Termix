import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Switch } from "@/components/switch";
import { ToolbarSelect } from "@/components/panel-layout";
import {
  browserAlerts,
  disableBrowserAlerts,
  enableBrowserAlerts,
  pushProblem,
  type PushChoices,
} from "@/lib/browser-push";
import { createPluginApi } from "@/lib/plugin-transport";
import {
  setKeepScreenOn,
  useKeepScreenOn,
  wakeLockProblem,
} from "@/lib/wake-lock";
import { getErrorMessage } from "@/lib/error-message";
import type { BrowserPush, Severity } from "../../../types/alerts/types";
import { SettingRow } from "../parts";
import { useSettings } from "../context";

function KeepScreenOnRow() {
  const { t } = useTranslation();
  const on = useKeepScreenOn();
  const problem = wakeLockProblem();
  return (
    <SettingRow
      id="device.keepScreenOn"
      label={t("settings.device.keepScreenOn")}
      hint={t(
        problem === "insecure"
          ? "settings.device.keepScreenOnInsecure"
          : problem === "unsupported"
            ? "settings.device.keepScreenOnUnsupported"
            : "settings.device.keepScreenOnHint",
      )}
    >
      <Switch
        checked={on && !problem}
        disabled={!!problem}
        onCheckedChange={setKeepScreenOn}
      />
    </SettingRow>
  );
}

const PROBLEMS = {
  insecure: "settings.device.browserAlertsInsecure",
  iosInstall: "settings.device.browserAlertsIos",
  unsupported: "settings.device.browserAlertsUnsupported",
  blocked: "settings.device.browserAlertsBlocked",
} as const;

/** The desktop app has its own notifications. */
function BrowserAlertsRows() {
  const { t } = useTranslation();
  const [state, setState] = React.useState<BrowserPush | null>(null);
  const [problem, setProblem] = React.useState(pushProblem);
  const [busy, setBusy] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    browserAlerts()
      .then((current) => alive && setState(current))
      .catch(() => {})
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(
        getErrorMessage(error, t("settings.device.browserAlertsFailed")),
      );
    } finally {
      setBusy(false);
    }
  };

  const enable = (choices: PushChoices = {}) =>
    run(async () => {
      const result = await enableBrowserAlerts(choices);
      if (result === "blocked") setProblem(pushProblem() ?? "blocked");
      else if (result === "unavailable")
        toast.error(t("settings.device.browserAlertsUnavailable"));
      else setState(result);
    });

  const toggle = (on: boolean) =>
    on
      ? void enable()
      : void run(async () => {
          await disableBrowserAlerts();
          setState(null);
        });

  const test = () =>
    run(async () => {
      const { data } = await createPluginApi("alerts").post<{
        ok: boolean;
        error?: string;
      }>(`/channels/${state!.channelId}/test`);
      if (!data.ok) toast.error(data.error);
    });

  return (
    <>
      <SettingRow
        id="device.browserAlerts"
        label={t("settings.device.browserAlerts")}
        hint={t(
          problem ? PROBLEMS[problem] : "settings.device.browserAlertsHint",
        )}
      >
        <Switch
          checked={!!state && !problem}
          disabled={busy || !!problem}
          onCheckedChange={toggle}
        />
      </SettingRow>
      {state && !problem && (
        <>
          <SettingRow
            id="device.browserAlertsLevel"
            label={t("settings.device.browserAlertsLevel")}
          >
            <div className="flex flex-wrap items-center gap-2">
              <ToolbarSelect<Severity>
                label={t("settings.device.browserAlertsLevel")}
                value={state.minSeverity}
                disabled={busy}
                options={[
                  { value: "info", label: t("settings.device.levelInfo") },
                  {
                    value: "warning",
                    label: t("settings.device.levelWarning"),
                  },
                  {
                    value: "critical",
                    label: t("settings.device.levelCritical"),
                  },
                ]}
                onChange={(minSeverity) => void enable({ minSeverity })}
              />
              <Button disabled={busy} onClick={() => void test()}>
                {t("settings.device.browserAlertsTest")}
              </Button>
            </div>
          </SettingRow>
          <SettingRow
            id="device.browserAlertsHide"
            label={t("settings.device.browserAlertsHide")}
            hint={t("settings.device.browserAlertsHideHint")}
          >
            <Switch
              checked={state.hideContent}
              disabled={busy}
              onCheckedChange={(hideContent) => void enable({ hideContent })}
            />
          </SettingRow>
        </>
      )}
    </>
  );
}

/** The rows of This device in a browser or an installed web app. */
export function WebDeviceRows() {
  const { viewer } = useSettings();
  return (
    <>
      <KeepScreenOnRow />
      {(viewer.isAdmin || viewer.has("alerts.use")) && <BrowserAlertsRows />}
    </>
  );
}
