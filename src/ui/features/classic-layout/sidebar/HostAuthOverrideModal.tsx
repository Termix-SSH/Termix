import { Select2 } from "@/components/select2";
import { FormFooter } from "@/components/list-kit";
import { InlineView } from "@/components/surface/surface-scope";
import { getCredentials } from "@/api/credentials-api";
import {
  getHostAuthOverride,
  getHostDeviceAuth,
  setHostAuthOverride,
  setHostDeviceAuth,
} from "@/main-axios";
import { isElectron } from "@/lib/electron";
import { type Credential, type Host } from "@/types/ui-types";
import {
  SSH_AUTH_PROTOCOL,
  type AuthOverrideProtocol,
} from "@/types/auth-protocols";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { getConnectedRemoteApi } from "@/lib/remote-server-api";
import { LoadingState } from "@/components/loading-state";
import { useTranslation } from "@/app-api";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { authProtocolLabel } from "@/hosts/editor/host-permissions";
import { DeviceLoginField, useDeviceLogin } from "./DeviceLoginField";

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
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [initialId, setInitialId] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const overrideState = host.authOverrides?.[protocol];
  // Set when the login comes from the folder (Termix 26.10.6 and later).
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
    () => getHostDeviceAuth(Number(host.id), protocol),
    (credentialId) =>
      setHostDeviceAuth(Number(host.id), protocol, credentialId),
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(false);

    const credentialsRequest = sharedCopySyncId
      ? getConnectedRemoteApi().then((api) => {
          if (!api) throw new Error("The linked server is not reachable");
          return api.get("/credentials").then((response) => response.data);
        })
      : getCredentials();

    Promise.all([
      credentialsRequest,
      getHostAuthOverride(Number(host.id), protocol, sharedCopySyncId),
    ])
      .then(([credentialResult, overrideResult]) => {
        if (cancelled) return;
        const nextCredentials = mapCredentials(credentialResult);
        const nextId =
          overrideResult.credentialId == null
            ? ""
            : String(overrideResult.credentialId);
        setCredentials(nextCredentials);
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
  }, [host.id, open, protocol, sharedCopySyncId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (deviceLogin.dirty) {
        await deviceLogin.save();
      }
      const credentialId = selectedId ? Number(selectedId) : null;
      if (selectedId !== initialId) {
        await setHostAuthOverride(
          Number(host.id),
          protocol,
          credentialId,
          sharedCopySyncId,
        );
      }
      toast.success(
        selectedId === initialId
          ? t("sharing.deviceLogin.saved")
          : credentialId === null
            ? t(
                ownerAuthShared
                  ? "hosts.sharing.authOverrideClearedToShared"
                  : "hosts.sharing.authOverrideCleared",
              )
            : t("hosts.sharing.authOverrideSaved"),
      );
      window.dispatchEvent(new CustomEvent("termix:hosts-changed"));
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
        title={
          <>
            {t("hosts.sharing.authOverrideTitleProtocol", {
              protocol: authProtocolLabel(protocol, t),
            })}
          </>
        }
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
        <p className="text-xs text-muted-foreground">
          {t(
            ownerAuthShared
              ? "hosts.sharing.authOverrideDescriptionShared"
              : "hosts.sharing.authOverrideDescriptionPrivate",
            { host: host.name },
          )}
        </p>
        {loading ? (
          <LoadingState label={t("common.loading")} />
        ) : loadError ? (
          <p className="border border-destructive/30 bg-destructive/5 p-3 text-destructive">
            {t("hosts.sharing.authOverrideLoadError")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <label
              htmlFor={`auth-override-${host.id}`}
              className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground"
            >
              {t("hosts.sharing.authOverrideCredentialLabel")}
            </label>
            <Select2
              id={`auth-override-${host.id}`}
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              className="flex h-8 w-full border border-border bg-(--field) px-3 py-1 text-xs outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">
                {t(
                  ownerAuthShared
                    ? "hosts.sharing.useSharedAuthentication"
                    : "hosts.sharing.noPersonalCredential",
                )}
              </option>
              {credentials.map((credential) => (
                <option key={credential.id} value={credential.id}>
                  {credential.username
                    ? `${credential.name} (${credential.username})`
                    : credential.name}
                </option>
              ))}
            </Select2>
            {credentials.length === 0 && (
              <p className="text-[10px] text-muted-foreground">
                {t("hosts.sharing.authOverrideNoCredentials")}
              </p>
            )}
            {overrideState?.required && selectedId === "" && (
              <p className="border border-warning/30 bg-warning/5 p-2 text-[10px] text-warning">
                {t("hosts.sharing.authOverrideRequired")}
              </p>
            )}
            {inheritedFolder && selectedId === "" && (
              <p className="text-[10px] text-muted-foreground">
                {t("sharing.folderLogin.inUse", { folder: inheritedFolder })}
              </p>
            )}
            <p className="text-[10px] text-muted-foreground">
              {t("hosts.sharing.authOverridePrivateHint")}
            </p>
          </div>
        )}
        <DeviceLoginField id={`device-login-${host.id}`} login={deviceLogin} />
      </InlineView>
    </span>
  );
}
