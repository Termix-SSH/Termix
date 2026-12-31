import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { Field, SwitchRow, TextRow, type FormState } from "./provider-rows";
import type { SsoProviderType } from "./sso-api";

const AUTHORIZATION_URLS: Partial<Record<SsoProviderType, string>> = {
  github: "https://github.com/login/oauth/authorize",
  google: "https://accounts.google.com/o/oauth2/v2/auth",
};

/** The client at the provider. GitHub and Google have fixed addresses. */
export function ClientSection({
  form,
  type,
  secretStored,
  onReadIssuer,
}: {
  form: FormState;
  type: SsoProviderType;
  secretStored: boolean;
  onReadIssuer: () => void;
}) {
  const { t } = useTranslation();
  const fixed = AUTHORIZATION_URLS[type];
  return (
    <SectionCard title={t("providers.sectionCredentials")}>
      <TextRow
        form={form}
        name="client_id"
        label={t("fields.clientId")}
        placeholder="your-client-id"
      />
      <Field
        form={form}
        name="client_secret"
        label={t("fields.clientSecret")}
        hint={secretStored ? t("fields.secretKeep") : undefined}
      >
        <PasswordInput
          value={form.fields.client_secret}
          onChange={(event) => form.set("client_secret", event.target.value)}
          placeholder="your-client-secret"
        />
      </Field>
      {fixed ? (
        <p className="text-small text-fg-dim break-all">
          {t("providers.authorizationUrl", { url: fixed })}
        </p>
      ) : (
        <>
          <Field
            form={form}
            name="issuer_url"
            label={t("fields.issuerUrl")}
            hint={t("fields.issuerUrlDesc")}
          >
            <div className="flex gap-2">
              <Input
                value={form.fields.issuer_url}
                onChange={(event) => form.set("issuer_url", event.target.value)}
                placeholder="https://provider"
                aria-invalid={!!form.errorOf("issuer_url")}
              />
              <Button
                className="shrink-0"
                busy={form.reading}
                disabled={!form.fields.issuer_url.trim()}
                onClick={onReadIssuer}
              >
                {t("providers.readIssuer")}
              </Button>
            </div>
          </Field>
          <TextRow
            form={form}
            name="authorization_url"
            label={t("fields.authUrl")}
            placeholder="https://provider/oauth2/auth"
          />
          <TextRow
            form={form}
            name="token_url"
            label={t("fields.tokenUrl")}
            placeholder="https://provider/oauth2/token"
          />
          <TextRow
            form={form}
            name="userinfo_url"
            label={t("fields.userinfoUrl")}
            placeholder="https://provider/oauth2/userinfo"
          />
        </>
      )}
    </SectionCard>
  );
}

/** Which claims name the person, and signing out at the provider too. */
export function OidcSections({ form }: { form: FormState }) {
  const { t } = useTranslation();
  return (
    <>
      <SectionCard title={t("providers.sectionClaims")}>
        <TextRow
          form={form}
          name="identifier_path"
          label={t("fields.userIdentifier")}
          placeholder="sub"
        />
        <TextRow
          form={form}
          name="name_path"
          label={t("fields.displayName")}
          placeholder="preferred_username"
        />
        <TextRow
          form={form}
          name="scopes"
          label={t("fields.scopes")}
          placeholder="openid email profile"
        />
        <TextRow
          form={form}
          name="group_claim"
          label={t("fields.groupClaim")}
          placeholder="groups"
          hint={t("fields.groupClaimDesc")}
        />
      </SectionCard>

      <SectionCard title={t("providers.sectionSignOut")}>
        <SwitchRow
          form={form}
          name="sign_out_at_provider"
          label={t("fields.signOutAtProvider")}
          hint={t("fields.signOutAtProviderDesc")}
        />
        {form.fields.sign_out_at_provider === "1" && (
          <TextRow
            form={form}
            name="end_session_url"
            label={t("fields.endSessionUrl")}
            placeholder="https://provider/oauth2/logout"
            hint={t("fields.endSessionUrlDesc")}
          />
        )}
      </SectionCard>
    </>
  );
}
