import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { FormActionRow } from "@/components/form-page";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { InlineView } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { readRoleMap } from "../../../types/role-map";
import { CopyLine } from "@/components/copy-line";
import { RequiredLabel } from "./RequiredLabel";
import {
  createSsoApi,
  type SsoProvider,
  type SsoProviderInput,
  type SsoProviderType,
} from "./sso-api";
import { getRoles } from "@/api/rbac-api";
import { anyErrorMessage } from "@/lib/error-message";

const AUTHORIZATION_URLS: Record<"github" | "google", string> = {
  github: "https://github.com/login/oauth/authorize",
  google: "https://accounts.google.com/o/oauth2/v2/auth",
};

type Fields = {
  client_id: string;
  client_secret: string;
  issuer_url: string;
  authorization_url: string;
  token_url: string;
  userinfo_url: string;
  identifier_path: string;
  name_path: string;
  scopes: string;
  allowed_users: string;
  admin_group: string;
  group_claim: string;
  role_map: string;
  ca_cert: string;
  sign_out_at_provider: string;
  end_session_url: string;
  saml_entry_point: string;
  saml_idp_cert: string;
  saml_idp_issuer: string;
  saml_sp_entity_id: string;
  saml_nameid_format: string;
  saml_identifier_attr: string;
  saml_email_attr: string;
  saml_name_attr: string;
  saml_groups_attr: string;
  saml_want_response_signed: string;
  saml_sp_private_key: string;
  saml_sp_cert: string;
};

const EMPTY_FIELDS: Fields = {
  client_id: "",
  client_secret: "",
  issuer_url: "",
  authorization_url: "",
  token_url: "",
  userinfo_url: "",
  identifier_path: "sub",
  name_path: "preferred_username",
  scopes: "openid email profile",
  allowed_users: "",
  admin_group: "",
  group_claim: "",
  role_map: "",
  ca_cert: "",
  sign_out_at_provider: "",
  end_session_url: "",
  saml_entry_point: "",
  saml_idp_cert: "",
  saml_idp_issuer: "",
  saml_sp_entity_id: "",
  saml_nameid_format: "",
  saml_identifier_attr: "",
  saml_email_attr: "",
  saml_name_attr: "",
  saml_groups_attr: "",
  saml_want_response_signed: "",
  saml_sp_private_key: "",
  saml_sp_cert: "",
};

const SECRET_FIELDS: Array<keyof Fields> = [
  "client_secret",
  "saml_sp_private_key",
];
const CLIENT_FIELDS: Array<keyof Fields> = ["client_id", "client_secret"];

const isSamlField = (key: string) => key.startsWith("saml_");

/** The ACS URL sits next to the OIDC callback. */
function acsUrlFrom(redirectUri: string): string {
  return redirectUri.replace(/\/callback$/, "/saml/acs");
}

const OIDC_ONLY_FIELDS: Array<keyof Fields> = [
  "issuer_url",
  "authorization_url",
  "token_url",
  "userinfo_url",
  "identifier_path",
  "name_path",
  "scopes",
  "group_claim",
  "sign_out_at_provider",
  "end_session_url",
];

function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <FormRow
      label={required ? <RequiredLabel>{label}</RequiredLabel> : label}
      hint={hint}
    >
      {children}
    </FormRow>
  );
}

function fieldsOf(provider: SsoProvider | null): Fields {
  const next = { ...EMPTY_FIELDS };
  for (const key of Object.keys(next) as Array<keyof Fields>) {
    const value = provider?.config[key];
    if (typeof value === "string") next[key] = value;
  }
  next.client_secret = "";
  next.saml_sp_private_key = "";
  return next;
}

/**
 * What is wrong with the group roles: a line that is no pair can't be saved,
 * a role that does not exist is only pointed out. Without leave to list the
 * roles, those are not checked.
 */
function useRoleMapError(
  value: string,
): { text: string; blocks: boolean } | null {
  const { t } = useTranslation();
  const [known, setKnown] = useState<Set<string> | null>(null);
  const used = value.trim() !== "";
  useEffect(() => {
    if (!used) return;
    getRoles()
      .then(({ roles }) => setKnown(new Set(roles.map((role) => role.name))))
      .catch(() => {});
  }, [used]);
  const { pairs, bad } = readRoleMap(value);
  if (bad.length > 0) {
    return { text: t("fields.roleMapBad", { line: bad[0] }), blocks: true };
  }
  const missing = pairs.find(({ role }) => known && !known.has(role));
  return missing
    ? {
        text: t("fields.roleMapUnknown", { role: missing.role }),
        blocks: false,
      }
    : null;
}

/** Add or edit one OpenID Connect, SAML, GitHub or Google provider. */
export function SsoProviderForm({
  provider,
  type,
  name,
  onNameChange,
  typeSelect,
  title,
  newRedirectUri,
  envRoleMap,
  onClose,
  onSaved,
}: {
  /** Null for a new one. */
  provider: SsoProvider | null;
  type: SsoProviderType;
  name: string;
  onNameChange: (name: string) => void;
  typeSelect: ReactNode;
  title: string;
  newRedirectUri: string;
  /** OIDC_ROLE_MAP, which wins over what is saved here. */
  envRoleMap?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const api = createSsoApi(usePluginApi());
  const isEdit = provider !== null;
  const [enabled, setEnabled] = useState(provider?.enabled ?? true);
  const [legacyCallback, setLegacyCallback] = useState(
    provider?.legacyCallback ?? false,
  );
  const [fields, setFields] = useState(() => fieldsOf(provider));
  const [saving, setSaving] = useState(false);
  const [metadataUrl, setMetadataUrl] = useState("");
  const [reading, setReading] = useState(false);

  const set = (key: keyof Fields) => (value: string) =>
    setFields((prev) => ({ ...prev, [key]: value }));
  const isSaml = type === "saml";
  const simplified = type !== "oidc";
  const hasGroups = isSaml || type === "oidc";
  const roleMapError = useRoleMapError(
    envRoleMap || !hasGroups ? "" : fields.role_map,
  );

  /** Fills the form with what the provider says about itself. */
  async function fillFrom(
    read: () => Promise<Partial<Fields>>,
    done: string,
    failed: string,
  ) {
    setReading(true);
    try {
      const filled = await read();
      setFields((prev) => ({ ...prev, ...filled }));
      toast.success(done);
    } catch (error) {
      toast.error(anyErrorMessage(error, failed));
    } finally {
      setReading(false);
    }
  }
  const readMetadata = () =>
    fillFrom(
      () => api.readSamlMetadata({ url: metadataUrl.trim() }),
      t("providers.readMetadataDone"),
      t("providers.readMetadataFailed"),
    );
  const readIssuer = () =>
    fillFrom(
      () => api.readIssuer(fields.issuer_url.trim(), fields.ca_cert),
      t("providers.readIssuerDone"),
      t("providers.readIssuerFailed"),
    );

  async function save() {
    if (!name.trim()) {
      toast.error(t("providers.nameRequired"));
      return;
    }
    if (roleMapError?.blocks) {
      toast.error(roleMapError.text);
      return;
    }
    // Empty fields are sent so a cleared value is cleared on the server, but
    // an empty secret is left out to keep the stored one. GitHub and Google
    // get their own endpoints and scopes, so the OIDC fields stay blank.
    const config: Record<string, string> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (SECRET_FIELDS.includes(key as keyof Fields) && !value.trim()) {
        continue;
      }
      const unused =
        (simplified && OIDC_ONLY_FIELDS.includes(key as keyof Fields)) ||
        (!hasGroups && key === "role_map") ||
        (isSaml && CLIENT_FIELDS.includes(key as keyof Fields)) ||
        (!isSaml && isSamlField(key));
      config[key] = unused ? "" : value.trim();
    }
    const input: SsoProviderInput = {
      name: name.trim(),
      type,
      enabled,
      config,
      ...(isEdit ? { legacyCallback } : {}),
    };
    setSaving(true);
    try {
      if (provider) await api.update(provider.id, input);
      else await api.create(input);
      toast.success(t("providers.saved"));
      onSaved();
      onClose();
    } catch (error) {
      toast.error(anyErrorMessage(error, t("providers.saveFailed")));
      setSaving(false);
    }
  }

  const secretHint = provider?.hasClientSecret
    ? t("fields.secretKeep")
    : undefined;
  const redirectUri = isSaml
    ? (provider?.redirectUri ?? acsUrlFrom(newRedirectUri))
    : legacyCallback
      ? (provider?.redirectUri ?? newRedirectUri)
      : newRedirectUri;

  const text = (
    key: keyof Fields,
    label: string,
    placeholder: string,
    options: { required?: boolean; hint?: string } = {},
  ) => (
    <Field label={label} required={options.required} hint={options.hint}>
      <Input
        value={fields[key]}
        onChange={(e) => set(key)(e.target.value)}
        placeholder={placeholder}
      />
    </Field>
  );

  const pem = (
    key: keyof Fields,
    label: string,
    hint: string,
    options: { required?: boolean; placeholder?: string } = {},
  ) => (
    <Field label={label} hint={hint} required={options.required}>
      <Textarea
        value={fields[key]}
        onChange={(e) => set(key)(e.target.value)}
        placeholder={
          options.placeholder ??
          "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
        }
        rows={4}
        className="font-mono resize-y"
      />
    </Field>
  );

  const samlSections = (
    <>
      <SectionCard title={t("providers.sectionIdp")}>
        <Field
          label={t("fields.samlMetadata")}
          hint={t("fields.samlMetadataDesc")}
        >
          <div className="flex gap-2">
            <Input
              value={metadataUrl}
              onChange={(e) => setMetadataUrl(e.target.value)}
              placeholder="https://idp.example/metadata.xml"
            />
            <Button
              className="shrink-0"
              busy={reading}
              disabled={!metadataUrl.trim()}
              onClick={() => void readMetadata()}
            >
              {t("providers.readMetadata")}
            </Button>
          </div>
        </Field>
        {text(
          "saml_entry_point",
          t("fields.samlEntryPoint"),
          "https://idp.example/saml/sso",
          { required: true, hint: t("fields.samlEntryPointDesc") },
        )}
        {text(
          "saml_idp_issuer",
          t("fields.samlIdpIssuer"),
          "https://idp.example/saml",
          { hint: t("fields.samlIdpIssuerDesc") },
        )}
        {pem(
          "saml_idp_cert",
          t("fields.samlIdpCert"),
          t("fields.samlIdpCertDesc"),
          { required: true },
        )}
      </SectionCard>

      <SectionCard title={t("providers.sectionServer")}>
        <Field
          label={t("providers.entityId")}
          hint={t("providers.entityIdDesc")}
        >
          <Input
            value={fields.saml_sp_entity_id}
            onChange={(e) => set("saml_sp_entity_id")(e.target.value)}
            placeholder={
              provider?.samlEntityId ??
              acsUrlFrom(newRedirectUri).replace(/\/acs$/, "/metadata")
            }
          />
        </Field>
        <FormRow
          label={t("providers.metadataUrl")}
          hint={
            provider?.samlMetadataUrl
              ? t("providers.metadataUrlDesc")
              : t("providers.metadataAfterSave")
          }
        >
          {provider?.samlMetadataUrl && (
            <CopyLine value={provider.samlMetadataUrl} />
          )}
        </FormRow>
        {text(
          "saml_nameid_format",
          t("fields.samlNameIdFormat"),
          "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
          { hint: t("fields.samlNameIdFormatDesc") },
        )}
        <FormRow
          label={t("fields.samlWantResponseSigned")}
          hint={t("fields.samlWantResponseSignedDesc")}
        >
          <Switch
            aria-label={t("fields.samlWantResponseSigned")}
            checked={fields.saml_want_response_signed === "1"}
            onCheckedChange={(on) =>
              set("saml_want_response_signed")(on ? "1" : "")
            }
          />
        </FormRow>
        <Field
          label={t("fields.samlSpKey")}
          hint={
            provider?.hasSpPrivateKey
              ? t("fields.samlSpKeyKeep")
              : t("fields.samlSpKeyDesc")
          }
        >
          <Textarea
            value={fields.saml_sp_private_key}
            onChange={(e) => set("saml_sp_private_key")(e.target.value)}
            placeholder={
              "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
            }
            rows={3}
            className="font-mono resize-y"
          />
        </Field>
        {pem(
          "saml_sp_cert",
          t("fields.samlSpCert"),
          t("fields.samlSpCertDesc"),
        )}
      </SectionCard>

      <SectionCard title={t("providers.sectionAttributes")}>
        {text(
          "saml_identifier_attr",
          t("fields.samlIdentifierAttr"),
          "NameID",
          { hint: t("fields.samlIdentifierAttrDesc") },
        )}
        {text("saml_email_attr", t("fields.samlEmailAttr"), "email", {
          hint: t("fields.samlAttrDesc"),
        })}
        {text("saml_name_attr", t("fields.samlNameAttr"), "uid", {
          hint: t("fields.samlAttrDesc"),
        })}
        {text("saml_groups_attr", t("fields.samlGroupsAttr"), "groups", {
          hint: t("fields.samlAttrDesc"),
        })}
      </SectionCard>
    </>
  );

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      header={
        <FormActionRow
          title={title}
          actions={
            <Button variant="primary" busy={saving} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          }
          end={
            <>
              <DocsLink
                core={
                  simplified
                    ? "singleSignOnAddAProvider"
                    : "singleSignOnOidcFields"
                }
              />
              <Button variant="ghost" onClick={onClose}>
                {t("common.cancel")}
              </Button>
            </>
          }
        />
      }
    >
      <SectionCard title={t("providers.sectionGeneral")}>
        {typeSelect}
        <Field label={t("providers.name")} required>
          <Input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={t("providers.namePlaceholder")}
          />
        </Field>
        <FormRow
          label={t("providers.enabled")}
          hint={t("providers.enabledDesc")}
        >
          <Switch
            aria-label={t("providers.enabled")}
            checked={enabled}
            onCheckedChange={setEnabled}
          />
        </FormRow>
        <FormRow
          label={isSaml ? t("providers.acsUrl") : t("providers.redirectUri")}
          hint={
            isSaml ? t("providers.acsUrlDesc") : t("providers.redirectUriDesc")
          }
        >
          <CopyLine value={redirectUri} />
        </FormRow>
        {isEdit && !isSaml && provider.legacyCallback && (
          <FormRow
            label={t("providers.legacyCallback")}
            hint={t("providers.legacyCallbackDesc", {
              uri: newRedirectUri,
            })}
          >
            <Switch
              aria-label={t("providers.legacyCallback")}
              checked={legacyCallback}
              onCheckedChange={setLegacyCallback}
            />
          </FormRow>
        )}
      </SectionCard>

      {isSaml && samlSections}

      {!isSaml && (
        <SectionCard title={t("providers.sectionCredentials")}>
          {text("client_id", t("fields.clientId"), "your-client-id", {
            required: true,
          })}
          <Field
            label={t("fields.clientSecret")}
            required={!provider?.hasClientSecret}
            hint={secretHint}
          >
            <PasswordInput
              value={fields.client_secret}
              onChange={(e) => set("client_secret")(e.target.value)}
              placeholder="your-client-secret"
            />
          </Field>
          {simplified ? (
            <p className="text-small text-fg-dim break-all">
              {t("providers.authorizationUrl", {
                url: AUTHORIZATION_URLS[type as "github" | "google"],
              })}
            </p>
          ) : (
            <>
              <Field
                label={t("fields.issuerUrl")}
                hint={t("fields.issuerUrlDesc")}
                required
              >
                <div className="flex gap-2">
                  <Input
                    value={fields.issuer_url}
                    onChange={(e) => set("issuer_url")(e.target.value)}
                    placeholder="https://provider"
                  />
                  <Button
                    className="shrink-0"
                    busy={reading}
                    disabled={!fields.issuer_url.trim()}
                    onClick={() => void readIssuer()}
                  >
                    {t("providers.readIssuer")}
                  </Button>
                </div>
              </Field>
              {text(
                "authorization_url",
                t("fields.authUrl"),
                "https://provider/oauth2/auth",
                { required: true },
              )}
              {text(
                "token_url",
                t("fields.tokenUrl"),
                "https://provider/oauth2/token",
                { required: true },
              )}
              {text(
                "userinfo_url",
                t("fields.userinfoUrl"),
                "https://provider/oauth2/userinfo",
              )}
            </>
          )}
        </SectionCard>
      )}

      {!simplified && (
        <SectionCard title={t("providers.sectionClaims")}>
          {text("identifier_path", t("fields.userIdentifier"), "sub", {
            required: true,
          })}
          {text("name_path", t("fields.displayName"), "preferred_username", {
            required: true,
          })}
          {text("scopes", t("fields.scopes"), "openid email profile", {
            required: true,
          })}
          {text("group_claim", t("fields.groupClaim"), "groups", {
            hint: t("fields.groupClaimDesc"),
          })}
        </SectionCard>
      )}

      {!simplified && (
        <SectionCard title={t("providers.sectionSignOut")}>
          <FormRow
            label={t("fields.signOutAtProvider")}
            hint={t("fields.signOutAtProviderDesc")}
          >
            <Switch
              aria-label={t("fields.signOutAtProvider")}
              checked={fields.sign_out_at_provider === "1"}
              onCheckedChange={(on) =>
                set("sign_out_at_provider")(on ? "1" : "")
              }
            />
          </FormRow>
          {fields.sign_out_at_provider === "1" &&
            text(
              "end_session_url",
              t("fields.endSessionUrl"),
              "https://provider/oauth2/logout",
              { hint: t("fields.endSessionUrlDesc") },
            )}
        </SectionCard>
      )}

      <SectionCard title={t("providers.sectionAccess")}>
        <Field
          label={t("fields.allowedUsers")}
          hint={t("fields.allowedUsersDesc")}
        >
          <Textarea
            value={fields.allowed_users}
            onChange={(e) => set("allowed_users")(e.target.value)}
            placeholder={"user@example.com\nanother@example.com"}
            rows={3}
            className="font-mono resize-y"
          />
        </Field>
        {text("admin_group", t("fields.adminGroup"), "admin", {
          hint: t("fields.adminGroupDesc"),
        })}
        {hasGroups && (
          <FormRow
            label={t("fields.roleMap")}
            hint={
              envRoleMap
                ? t("fields.roleMapEnv", { name: "OIDC_ROLE_MAP" })
                : t("fields.roleMapDesc")
            }
            error={roleMapError?.text}
          >
            <Textarea
              value={envRoleMap ?? fields.role_map}
              disabled={!!envRoleMap}
              onChange={(e) => set("role_map")(e.target.value)}
              placeholder="helpdesk:support"
              rows={3}
              className="font-mono resize-y"
            />
          </FormRow>
        )}
        {!isSaml && pem("ca_cert", t("fields.caCert"), t("fields.caCertDesc"))}
      </SectionCard>
    </InlineView>
  );
}
