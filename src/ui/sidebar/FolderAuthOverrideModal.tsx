import { hostsChanged } from "@/lib/change-events";
import { Select } from "@/components/select";
import { FormFooter } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { getCredentials } from "@/api/credentials-api";
import { getFolderAuthOverride, setFolderAuthOverride } from "@/api/rbac-api";
import {
  getFolderDeviceAuth,
  setFolderDeviceAuth,
} from "@/api/ssh-host-management-api";
import type { AuthOverrideProtocol } from "@/types/auth-protocols";
import { authProtocolLabel } from "@/hosts/editor/host-permissions";
import { isElectron } from "@/lib/electron";
import { type Credential, type Host } from "@/types/ui-types";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { getConnectedRemoteApi } from "@/api/remote-server-api";
import { LoadingState } from "@/components/loading-state";
import { useTranslation } from "@/app-api";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DeviceLoginField } from "./DeviceLoginField";
import { useDeviceLogin } from "@/sidebar/use-device-login";

import { kit } from "@/components/kit-looks";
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
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [initialId, setInitialId] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const sharedCopySyncId = sampleHost.sharedCopy
    ? (sampleHost.syncId ?? null)
    : null;
  const deviceLogin = useDeviceLogin(
    open && !!sampleHost.sharedCopy && isElectron(),
    () => getFolderDeviceAuth(folder, protocol),
    (credentialId) => setFolderDeviceAuth(folder, protocol, credentialId),
    protocol,
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    const credentialsRequest = sharedCopySyncId
      ? getConnectedRemoteApi().then((remote) => {
          if (!remote) throw new Error("The linked server is not reachable");
          return remote.get("/credentials").then((response) => response.data);
        })
      : getCredentials();
    Promise.all([
      credentialsRequest,
      getFolderAuthOverride(folder, protocol, sharedCopySyncId),
    ])
      .then(([credentialResult, overrideResult]) => {
        if (cancelled) return;
        const nextId =
          overrideResult.credentialId == null
            ? ""
            : String(overrideResult.credentialId);
        setCredentials(mapCredentials(credentialResult));
        setSelectedId(nextId);
        setInitialId(nextId);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [folder, open, protocol, sharedCopySyncId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (deviceLogin.dirty) {
        await deviceLogin.save();
      }
      const credentialId = selectedId ? Number(selectedId) : null;
      if (selectedId !== initialId) {
        await setFolderAuthOverride(
          folder,
          protocol,
          credentialId,
          sharedCopySyncId,
        );
      }
      toast.success(
        t(
          selectedId === initialId
            ? "sharing.deviceLogin.saved"
            : credentialId === null
              ? "sharing.folderLogin.cleared"
              : "sharing.folderLogin.saved",
        ),
      );
      hostsChanged.notify();
      onOpenChange(false);
    } catch {
      toast.error(t("hosts.sharing.authOverrideSaveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <span
      className="contents"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <InlineView
        open={open}
        onOpenChange={onOpenChange}
        title={t("sharing.folderLogin.title")}
        footer={
          <FormFooter
            onCancel={() => onOpenChange(false)}
            onSave={() => void handleSave()}
            saving={saving}
            disabled={
              loading ||
              (selectedId === initialId && !deviceLogin.dirty) ||
              (loadError && selectedId !== initialId)
            }
          />
        }
      >
        <p className="text-small text-fg-dim">
          {t("sharing.folderLogin.description", { folder })}
        </p>
        {protocols.length > 1 && (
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
        )}
        {loading ? (
          <LoadingState label={t("common.loading")} />
        ) : loadError ? (
          <p className={`p-3 text-error ${kit.errorBox}`}>
            {t("hosts.sharing.authOverrideLoadError")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <label
              htmlFor={`folder-login-${folder}`}
              className="text-small font-strong text-fg-dim"
            >
              {t("hosts.sharing.authOverrideCredentialLabel")}
            </label>
            <Select
              id={`folder-login-${folder}`}
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              className="w-full"
            >
              <option value="">{t("sharing.folderLogin.none")}</option>
              {credentials.map((credential) => (
                <option key={credential.id} value={credential.id}>
                  {credential.username
                    ? `${credential.name} (${credential.username})`
                    : credential.name}
                </option>
              ))}
            </Select>
            {credentials.length === 0 && (
              <p className="text-small text-fg-dim">
                {t("hosts.sharing.authOverrideNoCredentials")}
              </p>
            )}
            <p className="text-small text-fg-dim">
              {t("sharing.folderLogin.hint")}
            </p>
          </div>
        )}
        <DeviceLoginField id={`device-login-${folder}`} login={deviceLogin} />
      </InlineView>
    </span>
  );
}
