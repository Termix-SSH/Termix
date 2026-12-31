import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/button";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";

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
  /** Holds admin rights the signed in person lacks, so only an admin may change it. */
  aboveCaller?: boolean;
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
