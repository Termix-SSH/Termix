import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  adminCreateUserCredential,
  adminGetHostPassword,
} from "@/api/admin-user-data-api";
import { createCredential, getHostPassword } from "@/api/credentials-api";
import { Button } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { credentialsChanged } from "@/lib/change-events";
import type { Host } from "@/types/ui-types";
import {
  toCredentialOption,
  type CredentialOption,
} from "../../quick-created-credential";
import type { HostFormState } from "../../use-host-form";
import { quickCredentialData, type SecretField } from "./quick-credential";

/** Saves the login typed on this host as a credential and picks it. */
export function QuickCredential({
  state,
  host,
  method,
  adminTargetUserId,
  onCreated,
}: {
  state: HostFormState;
  host: Host | null;
  method: string;
  adminTargetUserId?: string;
  onCreated: (credential: CredentialOption) => void;
}) {
  const { t } = useTranslation();
  const { form } = state;
  const ids = useId();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Enter can come again before the button has turned busy.
  const saving = useRef(false);

  const create = async () => {
    if (saving.current) return;
    const trimmed = name?.trim();
    if (!trimmed) {
      toast.error(t("hosts.credentialNameRequired"));
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      const data = await quickCredentialData(
        trimmed,
        method,
        form,
        host,
        (field: SecretField) =>
          adminTargetUserId
            ? adminGetHostPassword(adminTargetUserId, Number(host?.id), field)
            : getHostPassword(Number(host?.id), field),
      );
      const created = adminTargetUserId
        ? await adminCreateUserCredential(adminTargetUserId, data)
        : await createCredential(data);
      const credential = toCredentialOption(created);
      if (!credential) throw new Error(t("hosts.failedToSaveCredential"));
      onCreated(credential);
      toast.success(t("hosts.credentialCreated"));
      if (!adminTargetUserId) credentialsChanged.notify();
      setName(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      toast.error(message || t("hosts.failedToSaveCredential"));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  if (name === null) {
    return (
      <FormActions>
        <Button onClick={() => setName(form.name || form.username || "")}>
          {t("hosts.createCredentialFromHostBtn")}
        </Button>
      </FormActions>
    );
  }
  return (
    <FormRow
      label={t("hosts.friendlyNameLabel")}
      htmlFor={`${ids}-quick`}
      hint={t("hosts.createCredentialFromHostDesc")}
    >
      <Input
        id={`${ids}-quick`}
        autoFocus
        placeholder={t("placeholders.credentialName")}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void create();
        }}
      />
      <div className="flex gap-2">
        <Button busy={busy} onClick={() => void create()}>
          {t("hosts.addCredentialBtn")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => setName(null)}>
          {t("hosts.cancelBtn")}
        </Button>
      </div>
    </FormRow>
  );
}
