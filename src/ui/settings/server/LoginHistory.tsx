import { formatDateTime } from "@/lib/format";
import "@/i18n/parts/own-settings";
import * as React from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { AlertIcon, CheckIcon } from "@/components/icons";
import { ListRow } from "@/components/list";
import { Facts } from "@/components/panel-layout";
import {
  getLoginHistory,
  type LoginHistoryEntry,
} from "@/api/user-management-api";
import { Muted } from "../parts";
import { Pager } from "./users/shared";

const PAGE_SIZE = 10;

function methodLabel(t: TFunction, method: string): string {
  switch (method) {
    case "password":
      return t("settings.account.loginMethodPassword");
    case "passkey":
      return t("settings.account.loginMethodPasskey");
    case "proxy":
      return t("settings.account.loginMethodProxy");
    case "oidc":
      return t("settings.account.loginMethodSso");
    case "ldap":
      return "LDAP";
    default:
      return method;
  }
}

function resultLabel(t: TFunction, entry: LoginHistoryEntry): string {
  if (entry.success) return t("settings.account.loginOk");
  if (entry.reason === "wrong_password")
    return t("settings.account.loginWrongPassword");
  if (entry.reason === "wrong_code")
    return t("settings.account.loginWrongCode");
  return t("settings.account.loginRefused");
}

/** Good and failed sign ins, your own or one user's for an admin. */
export function LoginHistory({ userId }: { userId?: string }) {
  const { t } = useTranslation();
  const [entries, setEntries] = React.useState<LoginHistoryEntry[] | null>(
    null,
  );
  const [failed, setFailed] = React.useState(false);
  const [page, setPage] = React.useState(0);
  React.useEffect(() => {
    let current = true;
    getLoginHistory(userId)
      .then((list) => current && setEntries(list))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [userId]);

  if (failed) return <Muted>{t("settings.account.loginHistoryFailed")}</Muted>;
  if (!entries) return null;
  if (entries.length === 0)
    return <Muted>{t("settings.account.loginNone")}</Muted>;
  return (
    <div className="flex flex-col gap-2">
      {entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((entry) => {
        const facts = [
          entry.ipAddress,
          entry.device,
          methodLabel(t, entry.method),
        ];
        return (
          <div key={entry.id} className="flex min-w-0 flex-col gap-1">
            <ListRow
              boxed
              icon={entry.success ? <CheckIcon /> : <AlertIcon />}
              title={formatDateTime(entry.createdAt)}
              detail={<Facts className="max-md:hidden">{facts}</Facts>}
              end={
                <Badge variant={entry.success ? "neutral" : "warn"}>
                  {resultLabel(t, entry)}
                </Badge>
              }
            />
            {/* A phone has no room for these in the row. */}
            <Facts className="px-2 text-small text-fg-dim md:hidden [&>span:first-child]:shrink-0">
              {facts}
            </Facts>
          </div>
        );
      })}
      <Pager
        page={page}
        pages={Math.ceil(entries.length / PAGE_SIZE)}
        onPage={setPage}
      />
    </div>
  );
}
