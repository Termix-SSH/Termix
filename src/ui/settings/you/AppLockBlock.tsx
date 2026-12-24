import "@/i18n/parts/own-settings";
import "@/i18n/parts/app-lock";
import * as React from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { LockIcon } from "@/components/icons";
import { ToolbarSelect } from "@/components/panel-layout";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import { loadAppLock, lockApp, setAppLock, useAppLock } from "@/lib/app-lock";
import { desktopBridge } from "@/lib/desktop-bridge";
import type {
  DesktopLockSettings,
  DesktopPinResult,
} from "@/types/desktop-bridge";
import { Block, SettingRow } from "../parts";

const DELAYS = [1, 5, 15, 30, 60, 0];
const PIN_MIN = 4;

function problemText(t: TFunction, result: DesktopPinResult): string {
  if (result.reason === "wait")
    return t("appLock.wait", {
      seconds: Math.ceil((result.waitMs ?? 0) / 1000),
    });
  if (result.reason === "bad") return t("appLock.tooShort");
  if (result.reason === "wrong") return t("appLock.wrong");
  return t("settings.saveFailed");
}

/** Whether Windows Hello is set up on this PC. */
function useWindowsHello(platform: string | null): boolean {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    if (platform !== "win32" || !("PublicKeyCredential" in window)) return;
    let alive = true;
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
      .then((available) => alive && setReady(available))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [platform]);
  return ready;
}

/** Sets the first PIN, or changes it and turns the lock off. */
function PinForm({ on }: { on: boolean }) {
  const { t } = useTranslation();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const run = async (
    action: () => Promise<DesktopPinResult> | undefined,
    done: string,
  ) => {
    setError(null);
    setBusy(true);
    try {
      const result = await action();
      if (!result?.ok) {
        setError(problemText(t, result ?? { ok: false }));
        return;
      }
      setCurrent("");
      setNext("");
      setAgain("");
      toast.success(done);
      await loadAppLock();
    } catch {
      setError(t("settings.saveFailed"));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (next.length < PIN_MIN) return setError(t("appLock.tooShort"));
    if (next !== again) return setError(t("appLock.mismatch"));
    return run(
      () => desktopBridge()?.appLock.setPin(next, on ? current : undefined),
      t(on ? "appLock.changed" : "appLock.turnedOn"),
    );
  };
  const turnOff = () =>
    run(
      () => desktopBridge()?.appLock.turnOff(current),
      t("appLock.turnedOff"),
    );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="contents"
    >
      {on && (
        <FormRow label={t("appLock.current")}>
          <PasswordInput
            value={current}
            maxLength={64}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </FormRow>
      )}
      <SettingRow
        id="device.lock"
        label={t(on ? "appLock.newPin" : "appLock.pin")}
        hint={t("appLock.pinRule")}
      >
        <PasswordInput
          value={next}
          maxLength={64}
          onChange={(event) => setNext(event.target.value)}
        />
      </SettingRow>
      <FormRow label={t("appLock.again")} error={error}>
        <PasswordInput
          value={again}
          maxLength={64}
          onChange={(event) => setAgain(event.target.value)}
        />
      </FormRow>
      <FormActions>
        <Button type="submit" disabled={busy || !next || (on && !current)}>
          <LockIcon />
          {t(on ? "appLock.change" : "appLock.turnOn")}
        </Button>
        {on && (
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !current}
            onClick={() => void turnOff()}
          >
            {t("appLock.turnOff")}
          </Button>
        )}
      </FormActions>
    </form>
  );
}

/** Settings > This device: the lock of the desktop app. */
export function AppLockBlock() {
  const { t } = useTranslation();
  const lock = useAppLock();
  const [platform, setPlatform] = React.useState<string | null>(null);
  const hello = useWindowsHello(platform);
  React.useEffect(() => {
    void desktopBridge()
      ?.getPlatform?.()
      .then(setPlatform)
      .catch(() => {});
  }, []);
  if (!lock) return null;

  const choose = async (
    choices: Partial<
      Pick<DesktopLockSettings, "delay" | "onSleep" | "biometrics">
    >,
  ) => {
    setAppLock({ ...lock, ...choices });
    try {
      const saved = await desktopBridge()?.appLock.choose(choices);
      if (saved) setAppLock(saved);
    } catch {
      setAppLock(lock);
      toast.error(t("settings.saveFailed"));
    }
  };

  return (
    <Block
      title={t("settings.device.lock")}
      description={t("settings.device.lockHint")}
      actions={
        lock.on && <Button onClick={lockApp}>{t("appLock.lockNow")}</Button>
      }
    >
      {lock.on && (
        <>
          <SettingRow
            id="device.lockAfter"
            label={t("settings.device.lockAfter")}
          >
            <ToolbarSelect
              value={String(lock.delay)}
              label={t("settings.device.lockAfter")}
              options={DELAYS.map((minutes) => ({
                value: String(minutes),
                label: minutes
                  ? t("appLock.minutes", { count: minutes })
                  : t("appLock.never"),
              }))}
              onChange={(minutes) => void choose({ delay: Number(minutes) })}
            />
          </SettingRow>
          <SettingRow
            id="device.lockOnSleep"
            label={t("settings.device.lockOnSleep")}
            hint={t(
              platform === "linux"
                ? "appLock.onSleepHintLinux"
                : "appLock.onSleepHint",
            )}
          >
            <Switch
              checked={lock.onSleep}
              onCheckedChange={(onSleep) => void choose({ onSleep })}
            />
          </SettingRow>
          {(lock.touchId || hello) && (
            <SettingRow
              id="device.lockBiometrics"
              label={t(lock.touchId ? "appLock.touchId" : "appLock.hello")}
              hint={t(
                lock.touchId ? "appLock.touchIdHint" : "appLock.helloHint",
              )}
            >
              <Switch
                checked={lock.biometrics}
                onCheckedChange={(biometrics) => void choose({ biometrics })}
              />
            </SettingRow>
          )}
        </>
      )}
      <PinForm on={lock.on} />
    </Block>
  );
}
