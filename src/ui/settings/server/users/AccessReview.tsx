import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, IconButton } from "@/components/button";
import { DownloadIcon, SyncIcon } from "@/components/icons";
import { ListRow } from "@/components/list";
import { Facts, ToolbarSelect } from "@/components/panel-layout";
import { getUserList } from "@/api/user-management-api";
import type { Role } from "@/api/types";
import { roleLabel } from "@/lib/role-label";
import {
  downloadAccessReviewCsv,
  getAccessReview,
  type AccessKind,
  type AccessReviewFilter,
  type AccessReviewRow,
} from "@/api/user-lifecycle-api";
import { LoadFailed, Muted, PlaceLoading, SettingRow } from "../../parts";
import { shortDate } from "@/lib/format";
import { Pager } from "./shared";
import { saveBlob } from "@/settings/server/users/admin-user";
import { apiErrorMessage } from "@/lib/error-message";

const PAGE_SIZE = 50;
const ANY = "any";

function levelName(
  t: (key: string, options?: Record<string, unknown>) => string,
  row: AccessReviewRow,
): string {
  if (row.kind === "credential")
    return t(
      row.permissionLevel === "manage"
        ? "credentials.share.levelManage"
        : "credentials.share.levelUse",
    );
  return t(`hosts.sharing.levels.${row.permissionLevel}.label`, {
    defaultValue: row.permissionLevel,
  });
}

/**
 * Every share on the server: who can reach which host, folder or
 * credential, and how. Can start on one user.
 */
export function AccessReview({
  roles,
  userId: fixedUser,
}: {
  roles: Role[];
  userId?: string;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = React.useState<string>(ANY);
  const [userId, setUserId] = React.useState(fixedUser ?? ANY);
  const [roleId, setRoleId] = React.useState(ANY);
  const [page, setPage] = React.useState(0);
  const [rows, setRows] = React.useState<AccessReviewRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [users, setUsers] = React.useState<{ id: string; label: string }[]>([]);
  const request = React.useRef(0);

  React.useEffect(() => {
    if (fixedUser) return;
    getUserList()
      .then(({ users: list }) =>
        setUsers(
          list.map((user) => ({
            id: user.userId,
            label:
              (user as { display_name?: string | null }).display_name ||
              user.username,
          })),
        ),
      )
      .catch(() => {});
  }, [fixedUser]);

  const filter: AccessReviewFilter = React.useMemo(
    () => ({
      ...(kind !== ANY ? { kind: kind as AccessKind } : {}),
      ...(userId !== ANY ? { userId } : {}),
      ...(roleId !== ANY ? { roleId: Number(roleId) } : {}),
    }),
    [kind, userId, roleId],
  );

  const load = React.useCallback(
    (at: number) => {
      const mine = ++request.current;
      setLoading(true);
      getAccessReview({
        ...filter,
        limit: PAGE_SIZE,
        offset: at * PAGE_SIZE,
      })
        .then((answer) => {
          if (mine !== request.current) return;
          setFailed(false);
          setRows(answer.shares);
          setTotal(answer.total);
          setPage(at);
        })
        .catch(() => {
          if (mine === request.current) setFailed(true);
        })
        .finally(() => {
          if (mine === request.current) setLoading(false);
        });
    },
    [filter],
  );
  React.useEffect(() => load(0), [load]);

  const exportCsv = async () => {
    try {
      saveBlob(
        await downloadAccessReviewCsv(filter),
        "termix-access-review.csv",
      );
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.accessExportFailed")));
    }
  };

  return (
    <SettingRow
      id="users.accessReview"
      label={t("admin.sectionAccess")}
      hint={
        loading && rows.length === 0
          ? undefined
          : t("admin.accessCount", { count: total })
      }
      wide
    >
      <div className="flex flex-wrap items-center gap-2">
        <ToolbarSelect
          label={t("admin.accessKind")}
          value={kind}
          onChange={setKind}
          options={[
            { value: ANY, label: t("admin.accessKindAll") },
            ...(["host", "folder", "credential"] as const).map((value) => ({
              value,
              label: t(`admin.accessKind_${value}`),
            })),
          ]}
        />
        {!fixedUser && (
          <ToolbarSelect
            label={t("admin.accessUser")}
            value={userId}
            onChange={setUserId}
            options={[
              { value: ANY, label: t("admin.accessAnyUser") },
              ...users.map((user) => ({ value: user.id, label: user.label })),
            ]}
          />
        )}
        <ToolbarSelect
          label={t("admin.accessRole")}
          value={roleId}
          onChange={setRoleId}
          options={[
            { value: ANY, label: t("admin.accessAnyRole") },
            ...roles.map((role) => ({
              value: String(role.id),
              label: roleLabel(t, role.displayName),
            })),
          ]}
        />
        <Button onClick={() => void exportCsv()}>
          <DownloadIcon />
          {t("admin.accessExport")}
        </Button>
        <IconButton label={t("common.refresh")} onClick={() => load(page)}>
          <SyncIcon />
        </IconButton>
      </div>
      {failed && <LoadFailed onRetry={() => load(page)} />}
      {loading && rows.length === 0 ? (
        <PlaceLoading />
      ) : rows.length === 0 ? (
        !failed && <Muted>{t("admin.accessEmpty")}</Muted>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((row) => (
            <ListRow
              boxed
              key={`${row.kind}-${row.accessId}`}
              title={row.targetName}
              detail={
                <Facts>
                  {t(`admin.accessKind_${row.kind}`)}
                  {levelName(t, row)}
                  {row.granteeUsername
                    ? t("admin.accessToUser", { name: row.granteeUsername })
                    : row.granteeRoleName
                      ? t("admin.accessToRole", { name: row.granteeRoleName })
                      : null}
                  {row.ownerUsername
                    ? t("admin.accessOwner", { name: row.ownerUsername })
                    : null}
                  {row.grantedByUsername
                    ? t("admin.accessGrantedBy", {
                        name: row.grantedByUsername,
                      })
                    : null}
                  {row.expiresAt
                    ? t("admin.accessExpires", {
                        date: shortDate(row.expiresAt),
                      })
                    : null}
                  {row.lastAccessedAt
                    ? t("admin.accessLastUsed", {
                        date: shortDate(row.lastAccessedAt),
                      })
                    : null}
                </Facts>
              }
            />
          ))}
        </div>
      )}
      <Pager
        page={page}
        pages={Math.max(1, Math.ceil(total / PAGE_SIZE))}
        onPage={load}
        disabled={loading}
      />
    </SettingRow>
  );
}
