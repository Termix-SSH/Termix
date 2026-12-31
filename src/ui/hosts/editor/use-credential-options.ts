import { credentialsChanged } from "@/lib/change-events";
import { useEffect, useState } from "react";
import { getCredentials } from "@/api/credentials-api";
import { adminGetUserCredentials } from "@/api/admin-user-data-api";
import { mapCredentials } from "@/sidebar/HostManagerData";
import type { CredentialOption } from "./quick-created-credential";

/** The saved credentials a host can log in with, kept fresh. */
export function useCredentialOptions(
  adminTargetUserId?: string,
): CredentialOption[] {
  const [list, setList] = useState<CredentialOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const request = adminTargetUserId
        ? adminGetUserCredentials(adminTargetUserId)
        : getCredentials();
      request
        .then((raw: unknown) => {
          if (cancelled) return;
          setList(
            mapCredentials(raw).map((credential) => ({
              id: String(credential.id),
              name: credential.name,
              username: credential.username ?? "",
            })),
          );
        })
        .catch(() => {});
    };
    load();
    const leave = credentialsChanged.subscribe(load);
    return () => {
      cancelled = true;
      leave();
    };
  }, [adminTargetUserId]);
  return list;
}
