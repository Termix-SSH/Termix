import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { PencilIcon } from "@/components/icons";
import { Choice, SwitchField } from "../../fields";
import type { CredentialOption } from "../../quick-created-credential";
import type { HostFormState } from "../../use-host-form";

/** Which saved credential signs in, and whose user name wins. */
export function CredentialFields({
  state,
  credentials,
  onEditCredential,
}: {
  state: HostFormState;
  credentials: CredentialOption[];
  onEditCredential?: (credentialId: string) => void;
}) {
  const { t } = useTranslation();
  const { form, setField, lockLogin } = state;
  const selected = credentials.find(
    (c) => String(c.id) === String(form.credentialId),
  );
  return (
    <>
      <FormRow
        label={t("hosts.storedCredential")}
        hint={lockLogin ? t("hosts.sharing.ownerOnlyControl") : undefined}
      >
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Choice
              label={t("hosts.storedCredential")}
              value={String(form.credentialId ?? "")}
              disabled={lockLogin}
              placeholder={t("hosts.selectACredential")}
              onChange={(id) => {
                setField("credentialId", id);
                if (form.overrideCredentialUsername) return;
                const chosen = credentials.find((c) => c.id === id);
                if (chosen?.username) setField("username", chosen.username);
              }}
              options={[
                { value: "", label: t("hosts.selectACredential") },
                ...credentials.map((c) => ({
                  value: String(c.id),
                  label: c.username ? `${c.name} (${c.username})` : c.name,
                })),
              ]}
            />
          </div>
          {onEditCredential && form.credentialId && (
            <IconButton
              variant="normal"
              label={t("hosts.editCredentialAction")}
              onClick={() => onEditCredential(String(form.credentialId))}
            >
              <PencilIcon />
            </IconButton>
          )}
        </div>
      </FormRow>
      {selected?.username && (
        <SwitchField
          label={t("hosts.overrideCredentialUsername")}
          hint={t("hosts.overrideCredentialUsernameDesc")}
          checked={form.overrideCredentialUsername}
          onChange={(on) => {
            setField("overrideCredentialUsername", on);
            if (!on) setField("username", selected.username);
          }}
        />
      )}
    </>
  );
}
