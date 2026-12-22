import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";
import {
  getExternalAutoProvision,
  getPasswordLoginAllowed,
  getPasswordResetAllowed,
  getRegistrationAllowed,
  getSecondFactorAfterExternalLogin,
  getSessionTimeout,
  isAdminHoldTicket,
  updateExternalAutoProvision,
  updatePasswordLoginAllowed,
  updatePasswordResetAllowed,
  updateRegistrationAllowed,
  updateSecondFactorAfterExternalLogin,
  updateSessionTimeout,
} from "@/main-axios";
import { hasUserAdminApi, requireUserAdminApi } from "../user-admin-api";
import { PlaceFields } from "../PlaceFields";
import { Advanced, Block, PlaceBody, ServerSwitch, SettingRow } from "../parts";

function PasswordLogin() {
  const { t } = useTranslation();
  const [state, setState] = React.useState({
    allowed: true,
    forced: false,
    loaded: false,
  });
  React.useEffect(() => {
    getPasswordLoginAllowed()
      .then((answer) =>
        setState({
          // When kept on by force the setting itself is off.
          allowed: answer.forced ? false : answer.allowed,
          forced: !!answer.forced,
          loaded: true,
        }),
      )
      .catch(() => {});
  }, []);
  const set = async (next: boolean) => {
    setState((current) => ({ ...current, allowed: next }));
    try {
      const answer: unknown = await updatePasswordLoginAllowed(next);
      if (isAdminHoldTicket(answer)) {
        setState((current) => ({ ...current, allowed: !next }));
        toast.info(t("admin.changeHeld", { minutes: answer.minutes }));
      }
    } catch (error) {
      setState((current) => ({ ...current, allowed: !next }));
      const message = (error as { response?: { data?: { error?: string } } })
        .response?.data?.error;
      toast.error(message || t("admin.updatePasswordLoginFailed"));
    }
  };
  return (
    <SettingRow
      id="login.passwordLogin"
      label={t("admin.allowPasswordLogin")}
      hint={t("admin.allowPasswordLoginDesc")}
      error={state.forced ? t("admin.passwordLoginForced") : undefined}
    >
      <Switch
        checked={state.allowed}
        disabled={!state.loaded}
        onCheckedChange={(on) => void set(on)}
      />
    </SettingRow>
  );
}

function SessionLength() {
  const { t } = useTranslation();
  const [hours, setHours] = React.useState("24");
  React.useEffect(() => {
    getSessionTimeout()
      .then((answer) => setHours(String(answer.timeoutHours)))
      .catch(() => {});
  }, []);
  const save = async () => {
    const value = parseInt(hours, 10);
    if (isNaN(value) || value < 1 || value > 720) {
      toast.error(t("admin.sessionTimeoutRange2"));
      return;
    }
    try {
      await updateSessionTimeout(value);
      toast.success(t("admin.sessionTimeoutSaved"));
    } catch {
      toast.error(t("admin.sessionTimeoutSaveFailed"));
    }
  };
  return (
    <SettingRow
      id="login.sessionLength"
      label={t("admin.sessionTimeout")}
      hint={t("admin.sessionTimeoutRange")}
    >
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={1}
          max={720}
          value={hours}
          aria-label={t("admin.sessionTimeout")}
          onChange={(event) => setHours(event.target.value)}
          className="w-auto"
        />
        <span className="text-normal text-fg-dim">{t("admin.hours")}</span>
        <Button onClick={() => void save()}>{t("common.save")}</Button>
      </div>
    </SettingRow>
  );
}

/** Settings > Login: who can sign in and how. */
export default function LoginPlace() {
  const { t } = useTranslation();
  const approval = hasUserAdminApi(
    "getExternalSignupApproval",
    "updateExternalSignupApproval",
  );
  return (
    <PlaceBody>
      <Block title={t("settings.place.login")}>
        <ServerSwitch
          id="login.registration"
          label={t("admin.allowRegistration")}
          hint={t("admin.allowRegistrationDesc")}
          fallback
          load={() => getRegistrationAllowed().then((answer) => answer.allowed)}
          save={(on) => updateRegistrationAllowed(on)}
        />
        <PasswordLogin />
        <ServerSwitch
          id="login.autoCreate"
          label={t("admin.externalAutoProvision")}
          hint={t("admin.externalAutoProvisionDesc")}
          load={() =>
            getExternalAutoProvision().then((answer) => answer.enabled)
          }
          save={(on) => updateExternalAutoProvision(on)}
        />
        {approval && (
          <ServerSwitch
            id="login.approveNew"
            label={t("admin.signupApproval")}
            hint={t("admin.signupApprovalDesc")}
            load={() =>
              requireUserAdminApi()
                .getExternalSignupApproval()
                .then((answer) => answer.enabled)
            }
            save={(on) =>
              requireUserAdminApi().updateExternalSignupApproval(on)
            }
          />
        )}
        <Advanced>
          <ServerSwitch
            id="login.passwordReset"
            label={t("admin.allowPasswordReset")}
            hint={t("admin.allowPasswordResetDesc")}
            fallback
            load={() => getPasswordResetAllowed()}
            save={(on) => updatePasswordResetAllowed(on)}
          />
        </Advanced>
      </Block>
      <PlaceFields
        place="login"
        extras={{
          "settings.login.sessions": { advanced: <SessionLength /> },
          "settings.login.twoStep": {
            advanced: (
              <ServerSwitch
                id="login.secondFactorExternal"
                label={t("admin.secondFactorAfterExternalLogin")}
                hint={t("admin.secondFactorAfterExternalLoginDesc")}
                load={() =>
                  getSecondFactorAfterExternalLogin().then(
                    (answer) => answer.enabled,
                  )
                }
                save={(on) => updateSecondFactorAfterExternalLogin(on)}
              />
            ),
          },
        }}
      />
    </PlaceBody>
  );
}
