import { formatDateTime } from "@/lib/format";
import type { AccessRecord } from "@/api/types";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  CheckIcon,
  ChecklistIcon,
  ShieldIcon,
  XIcon,
} from "@/components/icons";
import { ListCard } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { UserAvatar } from "@/components/user-avatar";
import { useTranslation } from "@/app-api";
import { roleLabel } from "@/lib/role-label";
import { type SharePermissionLevel } from "@/types/ui-types";
import { PERMISSION_LEVELS } from "./share-levels";

/** Who a host is shared with now, their level and when it ends. */
export function HostAccessList({
  records,
  loading,
  loaded,
  mayShare,
  onLevel,
  onRevoke,
}: {
  records: AccessRecord[];
  loading: boolean;
  loaded: boolean;
  /** Without it a share can only be taken away. */
  mayShare: boolean;
  onLevel: (record: AccessRecord, level: SharePermissionLevel) => void;
  onRevoke: (record: AccessRecord) => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t("hosts.sharing.currentAccess")}
      icon={<ChecklistIcon />}
    >
      <div className="flex flex-col gap-2">
        {loading && <LoadingState compact />}
        {loaded && records.length === 0 && (
          <div className="px-3 py-6 text-small text-fg-dim text-center">
            {t("hosts.sharing.noAccessEntries")}
          </div>
        )}
        {records.map((record) => {
          const expired =
            record.expiresAt && new Date(record.expiresAt) < new Date();
          return (
            <ListCard
              key={record.id}
              className="flex flex-col gap-1 px-3 py-2 text-small"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 min-w-0">
                  {record.targetType === "user" ? (
                    <UserAvatar
                      userId={record.userId}
                      className="size-3 text-fg-dim shrink-0"
                    />
                  ) : (
                    <ShieldIcon className="size-3 text-fg-dim shrink-0" />
                  )}
                  <span className="font-strong truncate">
                    {record.username ??
                      roleLabel(t, record.roleDisplayName) ??
                      record.roleName ??
                      record.userId ??
                      record.roleId}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild disabled={!mayShare}>
                      <Button size="sm" disabled={!mayShare}>
                        {t(
                          `hosts.sharing.levels.${record.permissionLevel ?? "connect"}.label`,
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="text-small">
                      {PERMISSION_LEVELS.map((level) => (
                        <DropdownMenuItem
                          key={level}
                          onClick={() => onLevel(record, level)}
                        >
                          {record.permissionLevel === level ? (
                            <CheckIcon className="size-3 me-1" />
                          ) : (
                            <span className="size-3 me-1" />
                          )}
                          {t(`hosts.sharing.levels.${level}.label`)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-error"
                    onClick={() => void onRevoke(record)}
                  >
                    {t("hosts.sharing.revoke")}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-small text-fg-dim ps-4">
                <span>
                  {t("hosts.sharing.grantedBy")}:{" "}
                  <span className="text-fg">
                    {record.grantedByUsername ?? "?"}
                  </span>
                </span>
                <span className={expired ? "text-error" : ""}>
                  {t("hosts.sharing.expires")}:{" "}
                  {expired ? (
                    <span className="inline-flex items-center gap-1 text-error">
                      <XIcon className="size-3" />
                      {t("hosts.sharing.expired")}
                    </span>
                  ) : record.expiresAt ? (
                    <span className="text-fg">
                      {formatDateTime(record.expiresAt)}
                    </span>
                  ) : (
                    <span className="text-fg">{t("hosts.sharing.never")}</span>
                  )}
                </span>
              </div>
            </ListCard>
          );
        })}
      </div>
    </SectionCard>
  );
}
