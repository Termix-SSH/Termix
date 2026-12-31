import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { getCredentials } from "@/api/credentials-api";
import { getConnectedRemoteApi } from "@/api/remote-server-api";
import { FormFooter } from "@/components/form-row";
import { kit } from "@/components/kit-looks";
import { LoadingState } from "@/components/loading-state";
import { Select } from "@/components/select";
import { InlineView } from "@/components/surface/surface-scope";
import { hostsChanged } from "@/lib/change-events";
import { mapCredentials } from "@/sidebar/HostManagerData";
import type { useDeviceLogin } from "@/sidebar/use-device-login";
import { type Credential } from "@/types/ui-types";
import { DeviceLoginField } from "./DeviceLoginField";

/** On a linked desktop a shared host uses the server's own credentials. */
async function readCredentials(onLinkedServer: boolean): Promise<Credential[]> {
  if (!onLinkedServer) return mapCredentials(await getCredentials());
  const remote = await getConnectedRemoteApi();
  if (!remote) throw new Error("The linked server is not reachable");
  return mapCredentials((await remote.get("/credentials")).data);
}

/** Picks the user's own login for something another user shared. */
export function LoginOverrideView({
  open,
  onOpenChange,
  id,
  title,
  intro,
  before,
  noneLabel,
  hints,
  loadKey,
  onLinkedServer,
  load,
  save,
  savedText,
  deviceLogin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  id: string;
  title: ReactNode;
  intro: string;
  before?: ReactNode;
  noneLabel: string;
  hints: (picked: boolean) => ReactNode;
  /** A new key reads the login again. */
  loadKey: string;
  onLinkedServer: boolean;
  load: () => Promise<{ credentialId?: number | null }>;
  save: (credentialId: number | null) => Promise<unknown>;
  savedText: (credentialId: number | null) => string;
  deviceLogin: ReturnType<typeof useDeviceLogin>;
}) {
  const { t } = useTranslation();
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [initialId, setInitialId] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const changed = selectedId !== initialId;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    Promise.all([readCredentials(onLinkedServer), load()])
      .then(([list, override]) => {
        if (cancelled) return;
        const next =
          override.credentialId == null ? "" : String(override.credentialId);
        setCredentials(list);
        setSelectedId(next);
        setInitialId(next);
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
    // `load` is a new function on every render, loadKey says when it differs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loadKey, onLinkedServer]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (deviceLogin.dirty) await deviceLogin.save();
      const credentialId = selectedId ? Number(selectedId) : null;
      if (changed) await save(credentialId);
      toast.success(
        changed ? savedText(credentialId) : t("sharing.deviceLogin.saved"),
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
        title={title}
        footer={
          <FormFooter
            onCancel={() => onOpenChange(false)}
            onSave={() => void handleSave()}
            saving={saving}
            disabled={
              loading ||
              (!changed && !deviceLogin.dirty) ||
              (loadError && changed)
            }
          />
        }
      >
        <p className="text-small text-fg-dim">{intro}</p>
        {before}
        {loading ? (
          <LoadingState label={t("common.loading")} />
        ) : loadError ? (
          <p className={`p-3 text-error ${kit.errorBox}`}>
            {t("hosts.sharing.authOverrideLoadError")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <label
              htmlFor={`own-login-${id}`}
              className="text-small font-strong text-fg-dim"
            >
              {t("hosts.sharing.authOverrideCredentialLabel")}
            </label>
            <Select
              id={`own-login-${id}`}
              value={selectedId}
              onChange={(event) => setSelectedId(event.target.value)}
              className="w-full"
            >
              <option value="">{noneLabel}</option>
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
            {hints(selectedId !== "")}
          </div>
        )}
        <DeviceLoginField id={`device-login-${id}`} login={deviceLogin} />
      </InlineView>
    </span>
  );
}
