import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { KeyIcon, PlusIcon, TrashIcon } from "@/components/icons";
import { ListRow } from "@/components/list-row";
import { Facts } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-scope";
import {
  deleteApiKey,
  getApiKeys,
  getUserList,
  type ApiKey,
} from "@/api/user-management-api";
import { NewApiKeyForm } from "../you/NewApiKeyForm";
import { Muted, SettingRow } from "../parts";

function day(value: string | null): string {
  return value ? value.split("T")[0] : "";
}

/** Every API key on the server, for admins. */
export function ServerApiKeys({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [keys, setKeys] = React.useState<ApiKey[] | null>(null);
  const [users, setUsers] = React.useState<
    { id: string; username: string }[] | null
  >(null);

  const load = React.useCallback(() => {
    getApiKeys()
      .then(({ apiKeys }) => setKeys(apiKeys))
      .catch(() => setKeys([]));
  }, []);
  React.useEffect(load, [load]);

  const startNew = () => {
    getUserList({ limit: 200 })
      .then(({ users: list }) =>
        setUsers(
          list.map((user) => ({ id: user.userId, username: user.username })),
        ),
      )
      .catch(() => setUsers([]));
  };

  const revoke = async (key: ApiKey) => {
    const ok = await confirm({
      title: t("admin.revokeKeyConfirm", { name: key.name }),
      confirmLabel: t("admin.revokeKey"),
    });
    if (!ok) return;
    try {
      await deleteApiKey(key.id);
      setKeys((list) => list?.filter((k) => k.id !== key.id) ?? null);
      toast.success(t("admin.revokeKeySuccess", { name: key.name }));
    } catch {
      toast.error(t("admin.revokeKeyFailed"));
    }
  };

  return (
    <SettingRow
      id="security.apiKeys"
      label={t("admin.sectionApiKeys")}
      hint={
        <>
          {t("admin.apiKeysCount", { count: keys?.length ?? 0 })}{" "}
          <DocsLink core="apiKeys">{t("admin.apiKeysDocsLink")}</DocsLink>{" "}
          {t("admin.apiKeysCliHint")}{" "}
          <DocsLink core="cli">{t("admin.apiKeysCliLink")}</DocsLink>
        </>
      }
      wide
    >
      {users ? (
        <NewApiKeyForm
          userId={userId}
          users={users}
          onCreated={load}
          onDone={() => setUsers(null)}
        />
      ) : (
        <Button className="w-fit" onClick={startNew}>
          <PlusIcon />
          {t("settings.account.newKey")}
        </Button>
      )}
      {keys?.length === 0 && <Muted>{t("settings.nothingHere")}</Muted>}
      <div className="flex flex-col">
        {keys?.map((key) => (
          <ListRow
            key={key.id}
            icon={<KeyIcon />}
            title={key.name}
            detail={
              <Facts>
                {key.username ?? key.userId}
                {`${key.tokenPrefix}...`}
                {day(key.createdAt)}
                {key.scopes?.length
                  ? t(
                      key.scopes.includes("operations:run")
                        ? "admin.apiKeyScopeActionsRun"
                        : "admin.apiKeyScopeActionsRead",
                    )
                  : null}
                {key.expiresAt ? day(key.expiresAt) : t("admin.apiKeyNoExpiry")}
              </Facts>
            }
            end={
              key.isActive ? undefined : (
                <Badge variant="error">{t("admin.revokedBadge")}</Badge>
              )
            }
            actions={[
              {
                id: "revoke",
                label: t("admin.revokeKey"),
                icon: <TrashIcon />,
                danger: true,
                onSelect: () => void revoke(key),
              },
            ]}
          />
        ))}
      </div>
    </SettingRow>
  );
}
