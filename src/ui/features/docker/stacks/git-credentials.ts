import React from "react";
import { getCredentials } from "@/api/credentials-api";
import { credentialsChanged } from "@/lib/change-events";
import { mapCredentials } from "@/sidebar/HostManagerData";

/** Which credential a URL takes: a token for https, a key for ssh. */
export function credentialKindFor(url: string): "password" | "key" | null {
  const value = url.trim();
  if (!value) return null;
  if (/^https:/i.test(value)) return "password";
  return "key";
}

export interface GitCredential {
  id: string;
  label: string;
}

export function useGitCredentials(
  kind: "password" | "key" | null,
): GitCredential[] {
  const [list, setList] = React.useState<
    Array<GitCredential & { type: string }>
  >([]);
  React.useEffect(() => {
    let cancelled = false;
    const load = () => {
      getCredentials()
        .then((raw) => {
          if (cancelled) return;
          setList(
            mapCredentials(raw).map((item) => ({
              id: String(item.id),
              type: item.type,
              label: item.username
                ? `${item.name || item.username} (${item.username})`
                : (item.name ?? String(item.id)),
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
  }, []);
  return React.useMemo(
    () => list.filter((item) => !kind || item.type === kind),
    [list, kind],
  );
}

/** A stack name suggested from a repository URL. */
export function nameFromUrl(url: string): string {
  const last = url
    .trim()
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .split(/[/:]/)
    .pop();
  return (last ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+/, "")
    .slice(0, 63);
}
