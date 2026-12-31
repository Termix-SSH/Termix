import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { useConfirm } from "@/components/surface/surface-hooks";
import { getUserList } from "@/api/user-management-api";
import {
  linkExternalToPasswordAccount,
  unlinkExternalFromPasswordAccount,
} from "@/api/external-account-api";
import { type AdminUser } from "./shared";
import { toAdminUser } from "@/settings/server/users/admin-user";
import { apiErrorMessage } from "@/lib/error-message";

/**
 * Joins a single sign-on account and a password account into one, or takes
 * the single sign-on part off again.
 */
export function LinkedLogin({
  user,
  onChange,
  onMerged,
}: {
  user: AdminUser;
  onChange: (changes: Partial<AdminUser>) => void;
  /** This account was folded into another one and is gone. */
  onMerged?: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [other, setOther] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const both = user.isExternal && !!user.passwordHash;

  const unlink = async () => {
    const ok = await confirm({
      title: t("admin.unlinkAccountTitle"),
      description: `${t("admin.unlinkAccountDesc", { username: user.username })} ${t("admin.unlinkAccountWarning")}`,
      confirmLabel: t("admin.unlinkAccount"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await unlinkExternalFromPasswordAccount(user.id);
      toast.success(t("admin.unlinkAccountSuccess"));
      onChange({ isExternal: false, passwordHash: undefined });
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.unlinkAccountFailed")));
    } finally {
      setBusy(false);
    }
  };

  const link = async () => {
    const name = other.trim();
    if (!name) return;
    const ok = await confirm({
      title: t("admin.linkAccountTitle"),
      description: [
        t("admin.linkAccountWarningTitle"),
        t("admin.linkAccountEffect1"),
        t("admin.linkAccountEffect2"),
        t("admin.linkAccountEffect3"),
      ].join(" "),
      confirmLabel: t("admin.linkAccounts"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (user.isExternal) {
        await linkExternalToPasswordAccount(user.id, name);
        toast.success(t("admin.linkAccountSuccess", { username: name }));
        onMerged?.();
        return;
      } else {
        const { users } = await getUserList({ search: name, limit: 20 });
        const external = users
          .map(toAdminUser)
          .find(
            (entry) =>
              entry.username === name &&
              entry.isExternal &&
              !entry.passwordHash,
          );
        if (!external) {
          toast.error(t("admin.linkAccountExternalNotFound"));
          return;
        }
        await linkExternalToPasswordAccount(external.id, user.username);
        onChange({ isExternal: true });
      }
      toast.success(t("admin.linkAccountSuccess", { username: name }));
      setOther("");
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.linkAccountFailed")));
    } finally {
      setBusy(false);
    }
  };

  if (both)
    return (
      <FormRow label={t("admin.linkAccountTitle")}>
        <Button variant="danger" busy={busy} onClick={() => void unlink()}>
          {t("admin.unlinkAccount")}
        </Button>
      </FormRow>
    );

  return (
    <FormRow
      label={t("admin.linkAccountTitle")}
      hint={
        user.isExternal
          ? t("admin.linkAccountDesc", { username: user.username })
          : t("admin.linkAccountDescLocal", { username: user.username })
      }
    >
      <div className="flex items-center gap-2">
        <Input
          value={other}
          aria-label={
            user.isExternal
              ? t("admin.linkAccountTargetUsername")
              : t("admin.linkAccountExternalUsername")
          }
          placeholder={
            user.isExternal
              ? t("admin.linkAccountTargetPlaceholder")
              : t("admin.linkAccountExternalPlaceholder")
          }
          onChange={(event) => setOther(event.target.value)}
        />
        <Button
          busy={busy}
          disabled={!other.trim()}
          onClick={() => void link()}
        >
          {t("admin.linkAccounts")}
        </Button>
      </div>
    </FormRow>
  );
}
