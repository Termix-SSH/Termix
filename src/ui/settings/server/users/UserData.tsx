import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { IconButton, AddButton } from "@/components/button";
import {
  KeyIcon,
  PencilIcon,
  ServerIcon,
  SyncIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { ListRow } from "@/components/list";
import { useConfirm } from "@/components/surface/surface-hooks";
import {
  adminDeleteUserCredential,
  adminDeleteUserHost,
  adminGetUserCredentials,
  adminGetUserHosts,
} from "@/api/admin-user-data-api";
import type { SSHHostWithStatus } from "@/api/types";
import type { Credential, Host } from "@/types/ui-types";
import { mapCredentials, sshHostToHost } from "@/sidebar/HostManagerData";
import { CredentialForm } from "@/credential/CredentialForm";
import { HostEditView } from "@/hosts/editor/HostEditView";
import { askDeleteForUser } from "@/trash/delete";
import { LoadFailed, Muted, PlaceLoading } from "../../parts";
import { type AdminUser } from "./shared";
import { apiErrorMessage } from "@/lib/error-message";

type Editor =
  | { kind: "host"; host: Host | null }
  | { kind: "credential"; credential: Credential | null }
  | null;

/** A user's hosts or credentials, which an admin can add, edit and delete. */
export function UserData({
  user,
  kind,
  onOpenHostTab,
}: {
  user: AdminUser;
  kind: "hosts" | "credentials";
  onOpenHostTab?: (host: Host) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [hosts, setHosts] = React.useState<Host[]>([]);
  const [credentials, setCredentials] = React.useState<Credential[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [editor, setEditor] = React.useState<Editor>(null);

  const loadHosts = React.useCallback(
    () =>
      adminGetUserHosts(user.id).then((raw) =>
        setHosts(raw.map((h) => sshHostToHost(h as SSHHostWithStatus))),
      ),
    [user.id],
  );
  const loadCredentials = React.useCallback(
    () =>
      adminGetUserCredentials(user.id).then((answer) =>
        setCredentials(mapCredentials(answer)),
      ),
    [user.id],
  );
  const reload = React.useCallback(() => {
    // The credential form lists hosts too, so both load either way.
    void Promise.allSettled([loadHosts(), loadCredentials()]).then((all) => {
      setLoaded(true);
      setFailed(all[kind === "hosts" ? 0 : 1].status === "rejected");
    });
  }, [loadHosts, loadCredentials, kind]);
  React.useEffect(reload, [reload]);

  if (editor) {
    const close = () => setEditor(null);
    return (
      <>
        {editor.kind === "host" ? (
          <HostEditView
            title={t("admin.managingUserData", { username: user.username })}
            subPage
            key={editor.host ? editor.host.id : "new-host"}
            host={editor.host}
            hosts={hosts}
            adminTargetUserId={user.id}
            onSaved={() => {
              close();
              reload();
            }}
            onCancel={close}
          />
        ) : (
          <CredentialForm
            title={t("admin.managingUserData", { username: user.username })}
            subPage
            key={editor.credential ? editor.credential.id : "new-credential"}
            credential={editor.credential}
            folders={[
              ...new Set(
                credentials
                  .map((entry) => entry.folder)
                  .filter((folder): folder is string => !!folder),
              ),
            ].sort()}
            hosts={hosts}
            adminTargetUserId={user.id}
            onDone={(saved) => {
              close();
              if (saved) reload();
            }}
          />
        )}
      </>
    );
  }

  const removeHost = async (host: Host) => {
    const answer = await askDeleteForUser(
      confirm,
      "hosts",
      t("admin.deleteHostConfirm", {
        name: host.name || host.ip,
        username: user.username,
      }),
      user.username,
    );
    if (!answer) return;
    try {
      await adminDeleteUserHost(user.id, Number(host.id), answer);
      setHosts((list) => list.filter((entry) => entry.id !== host.id));
      toast.success(t("admin.hostDeletedSuccess"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.hostDeleteFailed")));
    }
  };

  const removeCredential = async (credential: Credential) => {
    const answer = await askDeleteForUser(
      confirm,
      "credentials",
      t("admin.deleteCredentialConfirm", {
        name: credential.name,
        username: user.username,
      }),
      user.username,
    );
    if (!answer) return;
    try {
      await adminDeleteUserCredential(user.id, Number(credential.id), answer);
      setCredentials((list) =>
        list.filter((entry) => entry.id !== credential.id),
      );
      toast.success(t("admin.credentialDeletedSuccess"));
    } catch (error) {
      toast.error(apiErrorMessage(error, t("admin.credentialDeleteFailed")));
    }
  };

  const isHosts = kind === "hosts";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <AddButton
          variant="primary"
          onClick={() =>
            setEditor(
              isHosts
                ? { kind: "host", host: null }
                : { kind: "credential", credential: null },
            )
          }
          label={
            isHosts
              ? t("admin.addHostForUser")
              : t("admin.addCredentialForUser")
          }
        />
        <span className="flex-1 text-small text-fg-dim">
          {isHosts
            ? t("admin.hostsCount", { count: hosts.length })
            : t("admin.credentialsCount", { count: credentials.length })}
        </span>
        <IconButton label={t("common.refresh")} onClick={reload}>
          <SyncIcon />
        </IconButton>
      </div>
      {failed && <LoadFailed onRetry={reload} />}
      {!loaded && <PlaceLoading />}
      {loaded && !failed && isHosts && hosts.length === 0 && (
        <Muted>{t("admin.noHostsForUser")}</Muted>
      )}
      {loaded && !failed && !isHosts && credentials.length === 0 && (
        <Muted>{t("admin.noCredentialsForUser")}</Muted>
      )}
      <div className="flex flex-col gap-2">
        {isHosts
          ? hosts.map((host) => (
              <ListRow
                boxed
                key={host.id}
                icon={<ServerIcon />}
                title={host.name || host.ip}
                detail={`${host.username ? `${host.username}@` : ""}${host.ip}:${host.port}`}
                onOpen={() => setEditor({ kind: "host", host })}
                menu={[
                  ...(onOpenHostTab
                    ? [
                        {
                          id: "connect",
                          label: t("admin.connectToHost"),
                          icon: <TerminalIcon />,
                          onSelect: () => onOpenHostTab(host),
                        },
                      ]
                    : []),
                  {
                    id: "edit",
                    label: t("common.edit"),
                    icon: <PencilIcon />,
                    onSelect: () => setEditor({ kind: "host", host }),
                  },
                  {
                    id: "delete",
                    label: t("common.delete"),
                    icon: <TrashIcon />,
                    danger: true,
                    onSelect: () => void removeHost(host),
                  },
                ]}
              />
            ))
          : credentials.map((credential) => (
              <ListRow
                boxed
                key={credential.id}
                icon={<KeyIcon />}
                title={credential.name}
                detail={credential.username}
                onOpen={() => setEditor({ kind: "credential", credential })}
                menu={[
                  {
                    id: "edit",
                    label: t("common.edit"),
                    icon: <PencilIcon />,
                    onSelect: () =>
                      setEditor({ kind: "credential", credential }),
                  },
                  {
                    id: "delete",
                    label: t("common.delete"),
                    icon: <TrashIcon />,
                    danger: true,
                    onSelect: () => void removeCredential(credential),
                  },
                ]}
              />
            ))}
      </div>
    </div>
  );
}
