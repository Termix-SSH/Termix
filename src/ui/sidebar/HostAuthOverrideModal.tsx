import { useTranslation } from "@/app-api";
import { getHostAuthOverride, setHostAuthOverride } from "@/api/rbac-api";
import {
  getHostDeviceAuth,
  setHostDeviceAuth,
} from "@/api/ssh-host-management-api";
import { kit } from "@/components/kit-looks";
import { authProtocolLabel } from "@/hosts/editor/host-permissions";
import { isElectron } from "@/lib/electron";
import { useDeviceLogin } from "@/sidebar/use-device-login";
import {
  SSH_AUTH_PROTOCOL,
  type AuthOverrideProtocol,
} from "@/types/auth-protocols";
import { type Host } from "@/types/ui-types";
import { LoginOverrideView } from "./LoginOverrideView";

export function HostAuthOverrideModal({
  open,
  onOpenChange,
  host,
  protocol,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  host: Host;
  protocol: AuthOverrideProtocol;
}) {
  const { t } = useTranslation();
  const hostId = Number(host.id);
  const overrideState = host.authOverrides?.[protocol];
  // Set when the login comes from the folder.
  const inheritedFolder = (overrideState as { folder?: string } | undefined)
    ?.folder;
  const ownerAuthShared =
    overrideState?.ownerAuthShared ??
    (protocol === SSH_AUTH_PROTOCOL ? !!host.shareSshAuth : false);
  // A shared host's copy on a linked desktop: its override lives on the
  // server, against the server's own credentials.
  const sharedCopySyncId = host.sharedCopy ? (host.syncId ?? null) : null;
  const deviceLogin = useDeviceLogin(
    open && !!host.sharedCopy && isElectron(),
    () => getHostDeviceAuth(hostId, protocol),
    (credentialId) => setHostDeviceAuth(hostId, protocol, credentialId),
  );
  const clearedText = ownerAuthShared
    ? "hosts.sharing.authOverrideClearedToShared"
    : "hosts.sharing.authOverrideCleared";

  return (
    <LoginOverrideView
      open={open}
      onOpenChange={onOpenChange}
      id={String(host.id)}
      title={t("hosts.sharing.authOverrideTitleProtocol", {
        protocol: authProtocolLabel(protocol, t),
      })}
      intro={t(
        ownerAuthShared
          ? "hosts.sharing.authOverrideDescriptionShared"
          : "hosts.sharing.authOverrideDescriptionPrivate",
        { host: host.name },
      )}
      noneLabel={t(
        ownerAuthShared
          ? "hosts.sharing.useSharedAuthentication"
          : "hosts.sharing.noPersonalCredential",
      )}
      hints={(picked) => (
        <>
          {overrideState?.required && !picked && (
            <p className={`p-2 text-small text-warn ${kit.lineBox}`}>
              {t("hosts.sharing.authOverrideRequired")}
            </p>
          )}
          {inheritedFolder && !picked && (
            <p className="text-small text-fg-dim">
              {t("sharing.folderLogin.inUse", { folder: inheritedFolder })}
            </p>
          )}
          <p className="text-small text-fg-dim">
            {t("hosts.sharing.authOverridePrivateHint")}
          </p>
        </>
      )}
      loadKey={JSON.stringify([host.id, protocol, sharedCopySyncId])}
      onLinkedServer={!!sharedCopySyncId}
      load={() => getHostAuthOverride(hostId, protocol, sharedCopySyncId)}
      save={(credentialId) =>
        setHostAuthOverride(hostId, protocol, credentialId, sharedCopySyncId)
      }
      savedText={(credentialId) =>
        t(
          credentialId === null
            ? clearedText
            : "hosts.sharing.authOverrideSaved",
        )
      }
      deviceLogin={deviceLogin}
    />
  );
}
