import "@/i18n/parts/server-place-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  ExternalKeyError,
  rotateEncryptionKey,
  rotateSignInKey,
} from "@/api/key-rotation-api";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/surface/surface-scope";
import { SettingRow } from "../parts";

/** New server keys, for when an old one may have leaked. */
export function KeyRotation() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [busy, setBusy] = React.useState(false);

  const rotate = async (signIn: boolean) => {
    const ok = await confirm({
      title: t(
        signIn
          ? "settings.security.newSignInKeyConfirm"
          : "settings.security.newEncryptionKeyConfirm",
      ),
      description: t(
        signIn
          ? "settings.security.newSignInKeyHint"
          : "settings.security.newEncryptionKeyText",
      ),
      confirmLabel: t("settings.security.newKeyButton"),
      destructive: signIn,
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (signIn) {
        await rotateSignInKey();
        window.location.reload();
        return;
      }
      const { failedValues } = await rotateEncryptionKey();
      if (failedValues > 0)
        toast.warning(
          t("settings.security.newEncryptionKeyPartly", {
            count: failedValues,
          }),
        );
      else toast.success(t("settings.security.newEncryptionKeyDone"));
    } catch (error) {
      toast.error(
        error instanceof ExternalKeyError
          ? t("settings.security.newKeyExternal", {
              name: signIn ? "JWT_SECRET" : "ENCRYPTION_KEY",
            })
          : t("settings.security.newKeyFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingRow
        id="security.newSignInKey"
        label={t("settings.security.newSignInKey")}
        hint={t("settings.security.newSignInKeyHint")}
      >
        <Button disabled={busy} onClick={() => void rotate(true)}>
          {t("settings.security.newKeyButton")}
        </Button>
      </SettingRow>
      <SettingRow
        id="security.newEncryptionKey"
        label={t("settings.security.newEncryptionKey")}
        hint={t("settings.security.newEncryptionKeyHint")}
      >
        <Button disabled={busy} onClick={() => void rotate(false)}>
          {t("settings.security.newKeyButton")}
        </Button>
      </SettingRow>
    </>
  );
}
