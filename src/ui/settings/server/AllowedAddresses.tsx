import "@/i18n/parts/server-place-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import {
  getAllowedAddresses,
  updateAllowedAddresses,
  type AllowedAddressesState,
} from "@/api/settings-api";
import { Button } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { ToolbarSelect } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-scope";
import { Textarea } from "@/components/textarea";
import { Muted, SettingRow } from "../parts";

/** Which addresses can use the server, or only its admin accounts. */
export function AllowedAddresses() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [state, setState] = React.useState<AllowedAddressesState | null>(null);
  const [scope, setScope] =
    React.useState<AllowedAddressesState["scope"]>("all");
  const [list, setList] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    getAllowedAddresses()
      .then((next) => {
        setState(next);
        setScope(next.scope);
        setList(next.addresses.join("\n"));
      })
      .catch(() => {});
  }, []);

  const addresses = list
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const changed =
    state !== null &&
    (scope !== state.scope ||
      addresses.join("\n") !== state.addresses.join("\n"));

  const save = async (force = false) => {
    setBusy(true);
    setError(null);
    try {
      const saved = await updateAllowedAddresses({ scope, addresses }, force);
      setState((current) => current && { ...current, ...saved });
      setList(saved.addresses.join("\n"));
      toast.success(t("settings.security.adminWaitSaved"));
    } catch (failure) {
      const refused = failure instanceof ApiError ? failure : null;
      if (refused?.status === 409 && !force) {
        const ok = await confirm({
          title: t("settings.security.allowedLockout"),
          description: t("settings.security.allowedLockoutText", {
            address: state?.yourAddress,
          }),
          confirmLabel: t("settings.security.allowedLockoutButton"),
          destructive: true,
        });
        if (ok) await save(true);
      } else if (refused?.status === 400) {
        setError(t("settings.addressInvalid"));
      } else {
        toast.error(t("settings.saveFailed"));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingRow
      id="security.allowedAddresses"
      label={t("settings.security.allowedAddresses")}
      hint={t("settings.security.allowedAddressesHint")}
      wide
    >
      {state?.turnedOff && <Muted>{t("settings.security.allowedOff")}</Muted>}
      <FormRow label={t("settings.security.allowedFor")}>
        <ToolbarSelect
          value={scope}
          onChange={setScope}
          label={t("settings.security.allowedFor")}
          options={[
            { value: "all", label: t("settings.security.allowedForAll") },
            { value: "admins", label: t("settings.security.allowedForAdmins") },
          ]}
        />
      </FormRow>
      <FormRow
        label={t("settings.security.allowedList")}
        htmlFor="allowed-addresses"
        hint={
          state &&
          t("settings.security.allowedListHint", {
            address: state.yourAddress,
          })
        }
        error={error}
      >
        <Textarea
          id="allowed-addresses"
          rows={3}
          value={list}
          disabled={!state}
          spellCheck={false}
          className="font-mono resize-y"
          onChange={(event) => {
            setList(event.target.value);
            setError(null);
          }}
        />
      </FormRow>
      {state && !state.trustedProxiesSet && addresses.length > 0 && (
        <Muted>{t("settings.security.allowedProxies")}</Muted>
      )}
      <FormActions>
        <Button disabled={!changed || busy} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      </FormActions>
    </SettingRow>
  );
}
