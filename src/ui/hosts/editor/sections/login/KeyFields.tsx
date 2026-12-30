import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { UploadIcon } from "@/components/icons";
import { Textarea } from "@/components/textarea";
import type { HostFormState } from "../../use-host-form";
import { SecretInput } from "./SecretInput";

/** The private key, typed or read from a file, and its passphrase. */
export function KeyFields({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const { form, setField } = state;
  const ids = useId();
  const saved = form.key === "existing_key";
  return (
    <>
      <FormRow
        label={t("hosts.sshPrivateKey")}
        htmlFor={`${ids}-key`}
        hint={
          saved
            ? `${t("hosts.keySaved")}. ${t("hosts.keyReplaceNotice")}`
            : undefined
        }
      >
        <Textarea
          id={`${ids}-key`}
          rows={4}
          spellCheck={false}
          className="font-mono"
          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
          value={saved ? "" : form.key}
          onChange={(event) => setField("key", event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <label>
              <UploadIcon />
              {t("hostEditor.keyFromFile")}
              <input
                type="file"
                accept=".pem,.key,.ppk,.txt"
                className="sr-only"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setField("key", await file.text());
                  event.target.value = "";
                }}
              />
            </label>
          </Button>
          {form.key && (
            <Button variant="ghost" onClick={() => setField("key", "")}>
              {saved ? t("hosts.replaceKey") : t("hosts.clearKey")}
            </Button>
          )}
        </div>
      </FormRow>
      <FormRow label={t("hosts.keyPassphrase")} htmlFor={`${ids}-pass`}>
        <SecretInput
          id={`${ids}-pass`}
          value={form.keyPassword}
          saved="existing_key_password"
          savedLabel={t("hosts.keyPassphraseSaved")}
          placeholder={t("hosts.optional")}
          onChange={(value) => setField("keyPassword", value)}
        />
      </FormRow>
    </>
  );
}
