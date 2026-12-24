import { Select } from "@/components/select";
import { type DeviceLogin } from "@/main-axios";
import { useTranslation } from "@/app-api";
import { useEffect, useState } from "react";

/** A shared host's or folder's login kept on this desktop. */
export function useDeviceLogin(
  enabled: boolean,
  load: () => Promise<DeviceLogin>,
  save: (credentialId: number | null) => Promise<unknown>,
  /** Loads again when this changes, like another protocol. */
  key?: string,
) {
  const [credentials, setCredentials] = useState<DeviceLogin["credentials"]>(
    [],
  );
  const [value, setValue] = useState("");
  const [initial, setInitial] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    load()
      .then((result) => {
        if (cancelled) return;
        const id =
          result.credentialId == null ? "" : String(result.credentialId);
        setCredentials(result.credentials);
        setValue(id);
        setInitial(id);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load is new each render, key covers it
  }, [enabled, key]);

  return {
    enabled,
    credentials,
    value,
    setValue,
    dirty: value !== initial,
    save: () => save(value ? Number(value) : null),
  };
}

export function DeviceLoginField({
  id,
  login,
}: {
  id: string;
  login: ReturnType<typeof useDeviceLogin>;
}) {
  const { t } = useTranslation();
  if (!login.enabled) return null;
  return (
    <div className="flex flex-col gap-2 pt-3">
      <label htmlFor={id} className="text-small font-strong text-fg-dim">
        {t("sharing.deviceLogin.label")}
      </label>
      <Select
        id={id}
        value={login.value}
        onChange={(event) => login.setValue(event.target.value)}
        className="w-full"
      >
        <option value="">{t("sharing.deviceLogin.none")}</option>
        {login.credentials.map((credential) => (
          <option key={credential.id} value={credential.id}>
            {credential.username
              ? `${credential.name} (${credential.username})`
              : credential.name}
          </option>
        ))}
      </Select>
      <p className="text-small text-fg-dim">
        {t(
          login.credentials.length === 0
            ? "sharing.deviceLogin.noCredentials"
            : "sharing.deviceLogin.hint",
        )}
      </p>
    </div>
  );
}
