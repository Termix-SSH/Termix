import type { DeviceLogin } from "@/api/ssh-host-management-api";
import { useState, useEffect } from "react";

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
