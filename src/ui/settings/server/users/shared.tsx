/* eslint-disable react-refresh/only-export-components */
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/button";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import type { UserInfo } from "@/api/types";

export interface AdminUser {
  id: string;
  username: string;
  isAdmin: boolean;
  isExternal: boolean;
  passwordHash?: string;
  dataUnlocked?: boolean;
  secondFactorEnabled?: boolean;
  displayName?: string | null;
  email?: string | null;
  disabled?: boolean;
  /** "admin" or "pending_approval". */
  disabledReason?: string | null;
  lastLoginAt?: string | null;
}

/** A user list row as the admin screens use it. */
export function toAdminUser(user: UserInfo): AdminUser {
  const extra = user as UserInfo & {
    password_hash?: string;
    data_unlocked?: boolean;
    display_name?: string | null;
    email?: string | null;
    disabled?: boolean;
    disabled_reason?: string | null;
    last_login_at?: string | null;
  };
  return {
    id: user.userId,
    username: user.username,
    isAdmin: user.is_admin,
    isExternal: user.is_external ?? false,
    passwordHash: extra.password_hash,
    dataUnlocked: extra.data_unlocked,
    secondFactorEnabled: user.second_factor_enabled,
    displayName: extra.display_name ?? null,
    email: extra.email ?? null,
    disabled: !!extra.disabled,
    disabledReason: extra.disabled_reason ?? null,
    lastLoginAt: extra.last_login_at ?? null,
  };
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  return (
    (error as { response?: { data?: { error?: string } } }).response?.data
      ?.error || fallback
  );
}

export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

/** Saves a file the server sent. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Previous and next under a paged list. Zero based pages. */
export function Pager({
  page,
  pages,
  onPage,
  disabled,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between">
      <IconButton
        label={t("common.previous")}
        disabled={disabled || page <= 0}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeftIcon />
      </IconButton>
      <span className="text-small text-fg-dim">
        {t("admin.pageOf", { page: page + 1, total: pages })}
      </span>
      <IconButton
        label={t("common.next")}
        disabled={disabled || page + 1 >= pages}
        onClick={() => onPage(page + 1)}
      >
        <ChevronRightIcon />
      </IconButton>
    </div>
  );
}
