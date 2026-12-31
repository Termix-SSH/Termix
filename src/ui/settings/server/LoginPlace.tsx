import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import {
  getExternalAutoProvision,
  getPasswordResetAllowed,
  getSecondFactorAfterExternalLogin,
  isAdminHoldTicket,
  updateExternalAutoProvision,
  updatePasswordLoginAllowed,
  updatePasswordResetAllowed,
  updatePasswordRules,
  updateRegistrationAllowed,
  updateSecondFactorAfterExternalLogin,
  updateSignInMessage,
} from "@/api/user-management-api";
import {
  getPasswordLoginAllowed,
  getPasswordRules,
  getRegistrationAllowed,
  getSignInMessage,
} from "@/api/auth-api";
import { getSessionTimeout, updateSessionTimeout } from "@/api/settings-api";
import {
  getExternalSignupApproval,
  updateExternalSignupApproval,
} from "@/api/user-lifecycle-api";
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
  const [hours, setHours] = React.useState("");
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

const MAX_MESSAGE = 500;

function SignInMessage() {
  const { t } = useTranslation();
  const [message, setMessage] = React.useState<string | null>(null);
  React.useEffect(() => {
    getSignInMessage()
      .then(setMessage)
      .catch(() => {});
  }, []);
  const save = async () => {
    try {
      setMessage(await updateSignInMessage(message ?? ""));
      toast.success(t("settings.account.profileSaved"));
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };
  return (
    <SettingRow
      id="login.message"
      label={t("settings.login.message")}
      hint={t("settings.login.messageHint")}
    >
      <div className="flex flex-col items-start gap-2">
        <Textarea
          rows={3}
          maxLength={MAX_MESSAGE}
          value={message ?? ""}
          // Saving before it loaded would wipe what is there.
          disabled={message === null}
          aria-label={t("settings.login.message")}
          onChange={(event) => setMessage(event.target.value)}
          className="w-full"
        />
        <Button disabled={message === null} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      </div>
    </SettingRow>
  );
}

const MIN_LENGTH = { min: 8, max: 64 };

function MinLength() {
  const { t } = useTranslation();
  const [length, setLength] = React.useState("");
  React.useEffect(() => {
    getPasswordRules()
      .then((rules) => setLength(String(rules.minLength)))
      .catch(() => {});
  }, []);
  const save = async () => {
    const value = Number(length);
    if (
      !Number.isInteger(value) ||
      value < MIN_LENGTH.min ||
      value > MIN_LENGTH.max
    ) {
      toast.error(t("settings.login.minLengthRange", MIN_LENGTH));
      return;
    }
    try {
      await updatePasswordRules({ minLength: value });
      toast.success(t("settings.account.profileSaved"));
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };
  return (
    <SettingRow
      id="login.minLength"
      label={t("settings.login.minLength")}
      hint={t("settings.login.minLengthHint")}
    >
      <div className="flex items-center gap-2">
        <Input
          type="number"
          {...MIN_LENGTH}
          value={length}
          aria-label={t("settings.login.minLength")}
          onChange={(event) => setLength(event.target.value)}
          className="w-auto"
        />
        <Button onClick={() => void save()}>{t("common.save")}</Button>
      </div>
    </SettingRow>
  );
}

/** Settings > Login: who can sign in and how. */
export default function LoginPlace() {
  const { t } = useTranslation();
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
        <ServerSwitch
          id="login.approveNew"
          label={t("admin.signupApproval")}
          hint={t("admin.signupApprovalDesc")}
          load={() =>
            getExternalSignupApproval().then((answer) => answer.enabled)
          }
          save={(on) => updateExternalSignupApproval(on)}
        />
        <Advanced>
          <MinLength />
          <ServerSwitch
            id="login.checkBreached"
            label={t("settings.login.checkBreached")}
            hint={t("settings.login.checkBreachedHint")}
            load={() => getPasswordRules().then((rules) => rules.checkBreached)}
            save={(on) => updatePasswordRules({ checkBreached: on })}
          />
          <ServerSwitch
            id="login.passwordReset"
            label={t("admin.allowPasswordReset")}
            hint={t("admin.allowPasswordResetDesc")}
            fallback
            load={() => getPasswordResetAllowed()}
            save={(on) => updatePasswordResetAllowed(on)}
          />
          <SignInMessage />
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
