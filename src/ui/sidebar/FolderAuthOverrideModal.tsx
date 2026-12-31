import { useState } from "react";
import { useTranslation } from "@/app-api";
import { getFolderAuthOverride, setFolderAuthOverride } from "@/api/rbac-api";
import {
  getFolderDeviceAuth,
  setFolderDeviceAuth,
} from "@/api/ssh-host-management-api";
import { Select } from "@/components/select";
import { authProtocolLabel } from "@/hosts/editor/host-permissions";
import { isElectron } from "@/lib/electron";
import { useDeviceLogin } from "@/sidebar/use-device-login";
import type { AuthOverrideProtocol } from "@/types/auth-protocols";
import { type Host } from "@/types/ui-types";
import { LoginOverrideView } from "./LoginOverrideView";

/** The user's own login for every host shared with them in a folder. */
export function FolderAuthOverrideModal({
  open,
  onOpenChange,
  folder,
  sampleHost,
  protocols,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: string;
  /** A shared host in the folder, to reach the right server from a desktop. */
  sampleHost: Host;
  /** What the shared hosts in the folder can be opened with. */
  protocols: AuthOverrideProtocol[];
}) {
  const { t } = useTranslation();
  const [protocol, setProtocol] = useState(protocols[0]);
  const sharedCopySyncId = sampleHost.sharedCopy
    ? (sampleHost.syncId ?? null)
    : null;
  const deviceLogin = useDeviceLogin(
    open && !!sampleHost.sharedCopy && isElectron(),
    () => getFolderDeviceAuth(folder, protocol),
    (credentialId) => setFolderDeviceAuth(folder, protocol, credentialId),
    protocol,
  );

  return (
    <LoginOverrideView
      open={open}
      onOpenChange={onOpenChange}
      id={folder}
      title={t("sharing.folderLogin.title")}
      intro={t("sharing.folderLogin.description", { folder })}
      before={
        protocols.length > 1 && (
          <label className="flex flex-col gap-2 text-small font-strong text-fg-dim">
            {t("hosts.protocol")}
            <Select
              value={protocol}
              onChange={(event) => setProtocol(event.target.value)}
              className="w-full"
            >
              {protocols.map((id) => (
                <option key={id} value={id}>
                  {authProtocolLabel(id, t)}
                </option>
              ))}
            </Select>
          </label>
        )
      }
      noneLabel={t("sharing.folderLogin.none")}
      hints={() => (
        <p className="text-small text-fg-dim">
          {t("sharing.folderLogin.hint")}
        </p>
      )}
      loadKey={JSON.stringify([folder, protocol, sharedCopySyncId])}
      onLinkedServer={!!sharedCopySyncId}
      load={() => getFolderAuthOverride(folder, protocol, sharedCopySyncId)}
      save={(credentialId) =>
        setFolderAuthOverride(folder, protocol, credentialId, sharedCopySyncId)
      }
      savedText={(credentialId) =>
        t(
          credentialId === null
            ? "sharing.folderLogin.cleared"
            : "sharing.folderLogin.saved",
        )
      }
      deviceLogin={deviceLogin}
    />
  );
}
