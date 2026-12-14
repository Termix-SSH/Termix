import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { IconButton } from "@/components/button";
import { DeviceDesktopIcon, SyncIcon, TrashIcon } from "@/components/icons";
import { ListRow } from "@/components/list-row";
import { Facts } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  getSessions,
  revokeAllUserSessions,
  revokeSession,
} from "@/api/user-management-api";
import { Muted, SettingRow } from "../parts";

type Session = Awaited<ReturnType<typeof getSessions>>["sessions"][number];

/** Everyone signed in right now, with a way to sign them out. */
export function Sessions({ userId }: { userId?: string }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [sessions, setSessions] = React.useState<Session[] | null>(null);

  const load = React.useCallback(() => {
    getSessions()
      .then(({ sessions: list }) =>
        setSessions(userId ? list.filter((s) => s.userId === userId) : list),
      )
      .catch(() => setSessions([]));
  }, [userId]);
  React.useEffect(load, [load]);

  const revokeOne = async (session: Session) => {
    const ok = await confirm({
      title: t("admin.revokeSessionConfirm"),
      confirmLabel: t("admin.revokeSession"),
    });
    if (!ok) return;
    try {
      await revokeSession(session.id);
      setSessions((list) => list?.filter((s) => s.id !== session.id) ?? null);
    } catch {
      toast.error(t("admin.revokeSessionFailed"));
    }
  };

  const revokeAll = async (session: Session) => {
    const ok = await confirm({
      title: t("admin.revokeAllSessionsConfirm", {
        username: session.username ?? "",
      }),
      confirmLabel: t("admin.revokeAll"),
    });
    if (!ok) return;
    try {
      await revokeAllUserSessions(session.userId);
      setSessions(
        (list) => list?.filter((s) => s.userId !== session.userId) ?? null,
      );
      toast.success(t("admin.revokeAllSessionsSuccess"));
    } catch {
      toast.error(t("admin.revokeAllSessionsFailed"));
    }
  };

  return (
    <SettingRow
      id={userId ? "account.sessions" : "security.sessions"}
      label={t("admin.sectionSessions")}
      hint={t("admin.sessionsActive", { count: sessions?.length ?? 0 })}
      wide
    >
      <div className="flex justify-end">
        <IconButton label={t("common.refresh")} onClick={load}>
          <SyncIcon />
        </IconButton>
      </div>
      {sessions?.length === 0 && <Muted>{t("settings.nothingHere")}</Muted>}
      <div className="flex flex-col">
        {sessions?.map((session) => (
          <ListRow
            key={session.id}
            icon={<DeviceDesktopIcon />}
            title={session.username ?? session.userId}
            detail={
              <Facts>
                {session.deviceInfo}
                {t("admin.sessionActive", { time: session.lastActiveAt })}
                {t("admin.sessionExpires", { time: session.expiresAt })}
              </Facts>
            }
            end={
              session.isCurrentSession ? (
                <Badge variant="accent">{t("admin.youBadge")}</Badge>
              ) : undefined
            }
            actions={[
              {
                id: "revoke",
                label: t("admin.revokeSession"),
                icon: <TrashIcon />,
                danger: true,
                onSelect: () => void revokeOne(session),
              },
              {
                id: "revoke-all",
                label: t("admin.revokeAll"),
                danger: true,
                onSelect: () => void revokeAll(session),
              },
            ]}
          />
        ))}
      </div>
    </SettingRow>
  );
}
