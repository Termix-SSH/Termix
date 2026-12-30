import { useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { requestManage } from "@/manage/manage-requests";
import { SecretReferenceField } from "./SecretReferenceField";
import { SOURCES_PAGE_ID } from "./types";
import { useSources } from "./use-sources";

export interface SecretManagerFieldsProps {
  /** Which kind of login the reference stands for. */
  use: "password" | "key";
  onUse: (use: "password" | "key") => void;
  password: string;
  passwordSaved?: boolean;
  onPassword: (reference: string) => void;
  privateKey: string;
  privateKeySaved?: boolean;
  onPrivateKey: (reference: string) => void;
  passphrase: string;
  passphraseSaved?: boolean;
  onPassphrase: (reference: string) => void;
  onUsername?: (reference: string) => void;
  /** False where leaving for the sources page would drop unsaved work. */
  canManage?: boolean;
}

/** The fields of a login kept in a secret manager, in a host or credential. */
export function SecretManagerFields({
  use,
  onUse,
  password,
  passwordSaved,
  onPassword,
  privateKey,
  privateKeySaved,
  onPrivateKey,
  passphrase,
  passphraseSaved,
  onPassphrase,
  onUsername,
  canManage = true,
}: SecretManagerFieldsProps) {
  const { t } = useTranslation();
  const { sources, loading, failed } = useSources();

  return (
    <>
      <FormRow
        label={t("editor.useAs")}
        error={failed ? t("loadFailed") : undefined}
        hint={
          !loading && !failed && sources.length === 0
            ? t("picker.noSources")
            : undefined
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <ButtonGroup
            label={t("editor.useAs")}
            value={use}
            onChange={onUse}
            items={[
              { value: "password", label: t("editor.password") },
              { value: "key", label: t("editor.key") },
            ]}
          />
          {canManage && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                requestManage({
                  kind: "credential-page",
                  pageId: SOURCES_PAGE_ID,
                })
              }
            >
              {t("manage")}
            </Button>
          )}
        </div>
      </FormRow>
      {use === "password" ? (
        <SecretReferenceField
          key="password"
          label={t("editor.password")}
          value={password}
          saved={passwordSaved}
          sources={sources}
          onChange={onPassword}
          onUsername={onUsername}
        />
      ) : (
        <>
          <SecretReferenceField
            key="key"
            label={t("editor.key")}
            value={privateKey}
            saved={privateKeySaved}
            sources={sources}
            onChange={onPrivateKey}
            onUsername={onUsername}
          />
          <SecretReferenceField
            key="passphrase"
            label={t("editor.passphrase")}
            value={passphrase}
            saved={passphraseSaved}
            sources={sources}
            onChange={onPassphrase}
          />
        </>
      )}
    </>
  );
}
