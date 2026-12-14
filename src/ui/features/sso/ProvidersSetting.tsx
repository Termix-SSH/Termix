import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { FakeSwitch, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Select2 } from "@/components/select2";
import { Textarea } from "@/components/textarea";
import { copyToClipboard } from "@/lib/clipboard";
import { useConfirm, InlineView } from "@/components/surface/surface-scope";
import { usePluginApi, useTranslation } from "@/app-api";
import {
  createSsoApi,
  type SsoProvider,
  type SsoProviderInput,
  type SsoProviderType,
} from "./sso-api";
import { docsUrl } from "./docs";

const TYPE_LABELS: Record<SsoProviderType, string> = {
  oidc: "OIDC",
  github: "GitHub",
  google: "Google",
  saml: "SAML",
};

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

function errorMessage(error: unknown, fallback: string): string {
  const err = error as {
    response?: { data?: { error?: string } };
    message?: string;
  };
  return err.response?.data?.error || err.message || fallback;
}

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
    <div className="flex flex-col gap-1.5 min-w-0">
      <label className="text-xs font-semibold">
        {label}
        {required && <span className="text-accent-brand ml-1">*</span>}
      </label>
      {children}
      {hint && (
        <p className="text-[10px] text-muted-foreground leading-snug">{hint}</p>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
        {title}
      </span>
      {children}
    </div>
  );
}

function RedirectUri({ uri }: { uri: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1 min-w-0 border border-border bg-muted/30">
      <code className="flex-1 min-w-0 truncate text-[11px] font-mono text-muted-foreground px-2 py-1.5">
        {uri}
      </code>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 p-0 shrink-0 text-muted-foreground hover:text-foreground"
        title={t("providers.copy")}
        onClick={async () => {
          await copyToClipboard(uri);
          toast.success(t("providers.copied"));
        }}
      >
        <Copy className="size-3" />
      </Button>
    </div>
  );
}

function ProviderDialog({
  open,
  onOpenChange,
  provider,
  newRedirectUri,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: SsoProvider | null;
  newRedirectUri: string;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const api = createSsoApi(usePluginApi());
  const isEdit = provider !== null;
  const [name, setName] = useState("");
  const [type, setType] = useState<SsoProviderType>("oidc");
  const [enabled, setEnabled] = useState(true);
  const [legacyCallback, setLegacyCallback] = useState(false);
  const [fields, setFields] = useState<Fields>(EMPTY_FIELDS);
  const [saving, setSaving] = useState(false);
  const [metadataUrl, setMetadataUrl] = useState("");
  const [reading, setReading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(provider?.name ?? "");
    setType(provider?.type ?? "oidc");
    setEnabled(provider?.enabled ?? true);
    setLegacyCallback(provider?.legacyCallback ?? false);
    const config = provider?.config ?? {};
    const next = { ...EMPTY_FIELDS };
    for (const key of Object.keys(next) as Array<keyof Fields>) {
      const value = config[key];
      if (typeof value === "string") next[key] = value;
    }
    next.client_secret = "";
    next.saml_sp_private_key = "";
    setFields(next);
    setMetadataUrl("");
  }, [open, provider]);

  const set = (key: keyof Fields) => (value: string) =>
    setFields((prev) => ({ ...prev, [key]: value }));
  const isSaml = type === "saml";
  const simplified = type !== "oidc";

  async function readMetadata() {
    setReading(true);
    try {
      const read = await api.readSamlMetadata({ url: metadataUrl.trim() });
      setFields((prev) => ({ ...prev, ...read }));
      toast.success(t("providers.readMetadataDone"));
    } catch (error) {
      toast.error(errorMessage(error, t("providers.readMetadataFailed")));
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!name.trim()) {
      toast.error(t("providers.nameRequired"));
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
      onOpenChange(false);
    } catch (error) {
      toast.error(errorMessage(error, t("providers.saveFailed")));
    } finally {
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
      <Section title={t("providers.sectionIdp")}>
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
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={reading || !metadataUrl.trim()}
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
      </Section>

      <Section title={t("providers.sectionServer")}>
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
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold">
            {t("providers.metadataUrl")}
          </span>
          {provider?.samlMetadataUrl ? (
            <>
              <RedirectUri uri={provider.samlMetadataUrl} />
              <p className="text-[10px] text-muted-foreground leading-snug">
                {t("providers.metadataUrlDesc")}
              </p>
            </>
          ) : (
            <p className="text-[10px] text-muted-foreground leading-snug">
              {t("providers.metadataAfterSave")}
            </p>
          )}
        </div>
        {text(
          "saml_nameid_format",
          t("fields.samlNameIdFormat"),
          "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
          { hint: t("fields.samlNameIdFormatDesc") },
        )}
        <div className="border border-border px-3">
          <SettingRow
            label={t("fields.samlWantResponseSigned")}
            description={t("fields.samlWantResponseSignedDesc")}
          >
            <FakeSwitch
              checked={fields.saml_want_response_signed === "1"}
              onChange={(on) => set("saml_want_response_signed")(on ? "1" : "")}
            />
          </SettingRow>
        </div>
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
      </Section>

      <Section title={t("providers.sectionAttributes")}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
        </div>
      </Section>
    </>
  );

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? t("providers.edit") : t("providers.add")}
    >
      <p className="text-xs text-muted-foreground">
        {t("providers.dialogDesc")}{" "}
        <a
          href={
            simplified
              ? docsUrl("", "add-a-provider")
              : docsUrl("", "oidc-fields")
          }
          target="_blank"
          rel="noreferrer"
          className="text-accent-brand hover:underline"
        >
          {t("providers.docsLink")}
        </a>
      </p>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col gap-6">
        <Section title={t("providers.sectionGeneral")}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t("providers.name")} required>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("providers.namePlaceholder")}
              />
            </Field>
            <Field label={t("providers.type")}>
              <Select2
                value={type}
                disabled={isEdit}
                onChange={(e) => setType(e.target.value as SsoProviderType)}
                className="w-full"
              >
                {(Object.keys(TYPE_LABELS) as SsoProviderType[]).map(
                  (value) => (
                    <option key={value} value={value}>
                      {TYPE_LABELS[value]}
                    </option>
                  ),
                )}
              </Select2>
            </Field>
          </div>
          <div className="border border-border px-3">
            <SettingRow
              label={t("providers.enabled")}
              description={t("providers.enabledDesc")}
            >
              <FakeSwitch checked={enabled} onChange={setEnabled} />
            </SettingRow>
          </div>
        </Section>

        <Section
          title={isSaml ? t("providers.acsUrl") : t("providers.redirectUri")}
        >
          <div className="flex flex-col gap-1.5">
            <RedirectUri uri={redirectUri} />
            <p className="text-[10px] text-muted-foreground leading-snug">
              {isSaml
                ? t("providers.acsUrlDesc")
                : t("providers.redirectUriDesc")}
            </p>
          </div>
          {isEdit && !isSaml && provider.legacyCallback && (
            <div className="border border-border px-3">
              <SettingRow
                label={t("providers.legacyCallback")}
                description={t("providers.legacyCallbackDesc", {
                  uri: newRedirectUri,
                })}
              >
                <FakeSwitch
                  checked={legacyCallback}
                  onChange={setLegacyCallback}
                />
              </SettingRow>
            </div>
          )}
        </Section>

        {isSaml && samlSections}

        {!isSaml && (
          <Section title={t("providers.sectionCredentials")}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {text("client_id", t("fields.clientId"), "your-client-id", {
                required: true,
              })}
              <Field
                label={t("fields.clientSecret")}
                required={!provider?.hasClientSecret}
                hint={secretHint}
              >
                <PasswordInput
                  className="h-8 pr-8 text-xs"
                  value={fields.client_secret}
                  onChange={(e) => set("client_secret")(e.target.value)}
                  placeholder="your-client-secret"
                />
              </Field>
            </div>
            {simplified ? (
              <p className="text-[10px] text-muted-foreground break-all">
                {t("providers.authorizationUrl", {
                  url: AUTHORIZATION_URLS[type as "github" | "google"],
                })}
              </p>
            ) : (
              <>
                {text("issuer_url", t("fields.issuerUrl"), "https://provider", {
                  required: true,
                })}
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
          </Section>
        )}

        {!simplified && (
          <Section title={t("providers.sectionClaims")}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {text("identifier_path", t("fields.userIdentifier"), "sub", {
                required: true,
              })}
              {text(
                "name_path",
                t("fields.displayName"),
                "preferred_username",
                {
                  required: true,
                },
              )}
            </div>
            {text("scopes", t("fields.scopes"), "openid email profile", {
              required: true,
            })}
            {text("group_claim", t("fields.groupClaim"), "groups", {
              hint: t("fields.groupClaimDesc"),
            })}
          </Section>
        )}

        {!simplified && (
          <Section title={t("providers.sectionSignOut")}>
            <div className="border border-border px-3">
              <SettingRow
                label={t("fields.signOutAtProvider")}
                description={t("fields.signOutAtProviderDesc")}
              >
                <FakeSwitch
                  checked={fields.sign_out_at_provider === "1"}
                  onChange={(on) => set("sign_out_at_provider")(on ? "1" : "")}
                />
              </SettingRow>
            </div>
            {fields.sign_out_at_provider === "1" &&
              text(
                "end_session_url",
                t("fields.endSessionUrl"),
                "https://provider/oauth2/logout",
                { hint: t("fields.endSessionUrlDesc") },
              )}
          </Section>
        )}

        <Section title={t("providers.sectionAccess")}>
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
          {!isSaml &&
            pem("ca_cert", t("fields.caCert"), t("fields.caCertDesc"))}
        </Section>
      </div>

      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-border shrink-0">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          {t("providers.cancel")}
        </Button>
        <Button
          variant="outline"
          className="border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
          onClick={save}
          disabled={saving}
        >
          {saving ? t("providers.saving") : t("providers.save")}
        </Button>
      </div>
    </InlineView>
  );
}

/**
 * The "providers" custom field on the plugin's admin settings page: the
 * provider list with an editor, which a schema field cannot express.
 */
export function ProvidersSetting() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const api = createSsoApi(usePluginApi());
  const [providers, setProviders] = useState<SsoProvider[] | null>(null);
  const [newRedirectUri, setNewRedirectUri] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SsoProvider | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api.list();
      setProviders(result.providers);
      setNewRedirectUri(result.newRedirectUri);
    } catch (error) {
      setProviders([]);
      toast.error(errorMessage(error, t("providers.loadFailed")));
    }
    // api is rebuilt each render from the same client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleEnabled(provider: SsoProvider) {
    try {
      await api.update(provider.id, { enabled: !provider.enabled });
      await load();
    } catch (error) {
      toast.error(errorMessage(error, t("providers.saveFailed")));
    }
  }

  async function remove(provider: SsoProvider) {
    const ok = await confirm({
      title: t("providers.deleteConfirm"),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    try {
      await api.remove(provider.id);
      toast.success(t("providers.deleted"));
      await load();
    } catch (error) {
      toast.error(errorMessage(error, t("providers.deleteFailed")));
    }
  }

  if (providers === null) return null;

  return (
    <div className="flex flex-col gap-3 py-3 border-b border-border last:border-0">
      <span className="text-[10px] text-muted-foreground">
        <a
          href={docsUrl()}
          target="_blank"
          rel="noreferrer"
          className="text-accent-brand hover:underline"
        >
          {t("providers.docsLink")}
        </a>
      </span>
      {providers.length === 0 ? (
        <span className="text-xs text-muted-foreground">
          {t("providers.none")}
        </span>
      ) : (
        <div className="flex flex-col gap-2">
          {providers.map((provider) => (
            <div
              key={provider.id}
              className="flex flex-col gap-2 p-3 border border-border bg-background"
            >
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 flex items-center gap-1.5">
                  <span className="text-sm font-medium truncate">
                    {provider.name}
                  </span>
                  <span className="text-[9px] px-1 py-0.5 bg-muted text-muted-foreground font-mono uppercase shrink-0">
                    {TYPE_LABELS[provider.type] ?? provider.type}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void api.test(provider.id).then(
                      () => toast.success(t("providers.testPassed")),
                      () => toast.error(t("providers.testFailed")),
                    )
                  }
                >
                  {t("providers.test")}
                </Button>
                <FakeSwitch
                  checked={provider.enabled}
                  onChange={() => void toggleEnabled(provider)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setEditing(provider);
                    setDialogOpen(true);
                  }}
                  title={t("providers.edit")}
                >
                  <Pencil className="size-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                  onClick={() => void remove(provider)}
                  title={t("providers.delete")}
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>
              <RedirectUri uri={provider.redirectUri} />
            </div>
          ))}
        </div>
      )}
      <Button
        variant="outline"
        size="sm"
        className="self-start text-xs border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
        onClick={() => {
          setEditing(null);
          setDialogOpen(true);
        }}
      >
        <Plus className="size-3" />
        {t("providers.add")}
      </Button>
      <ProviderDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        provider={editing}
        newRedirectUri={newRedirectUri}
        onSaved={() => void load()}
      />
    </div>
  );
}
