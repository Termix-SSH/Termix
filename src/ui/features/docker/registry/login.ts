import React from "react";
import { getCredentials } from "@/api/credentials-api";
import { credentialsChanged } from "@/lib/change-events";
import { mapCredentials } from "@/sidebar/HostManagerData";
import type { LoginChoice } from "../types";

export interface LoginForm {
  mode: "default" | "credential" | "typed";
  credentialId: string;
  username: string;
  password: string;
  remember: boolean;
  keep: boolean;
}

export const emptyLogin = (mode: LoginForm["mode"] = "default"): LoginForm => ({
  mode,
  credentialId: "",
  username: "",
  password: "",
  remember: true,
  keep: false,
});

/** What the request sends. Undefined uses the login saved for the host. */
export function toLoginChoice(form: LoginForm): LoginChoice | undefined {
  if (form.mode === "credential" && form.credentialId) {
    return {
      credentialId: Number(form.credentialId),
      remember: form.remember,
      keep: form.keep,
    };
  }
  if (form.mode === "typed" && form.username && form.password) {
    return {
      username: form.username.trim(),
      password: form.password,
      keep: form.keep,
    };
  }
  return undefined;
}

export interface CredentialChoice {
  id: string;
  name: string;
  username: string;
}

/** Saved credentials that hold a password, which a registry can take. */
export function useLoginCredentials(active: boolean): CredentialChoice[] {
  const [list, setList] = React.useState<CredentialChoice[]>([]);
  React.useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const load = () => {
      getCredentials()
        .then((raw) => {
          if (cancelled) return;
          setList(
            mapCredentials(raw)
              .filter(
                (item) =>
                  item.type === "password" && item.hasPassword !== false,
              )
              .map((item) => ({
                id: String(item.id),
                name: item.name ?? "",
                username: item.username,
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
  }, [active]);
  return list;
}
