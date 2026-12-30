import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { CopyLine } from "@/components/copy-line";
import { DocsLink } from "@/components/docs-link";
import { FormActionRow } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { InlineView } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import { anyErrorMessage } from "@/lib/error-message";
import { AccessSection } from "./AccessSection";
import { ClientSection, OidcSections } from "./OidcSections";
import {
  acsUrlFrom,
  configFrom,
  fieldsOf,
  hasGroups,
  requiredFields,
  type Fields,
} from "./provider-fields";
import type { FormState } from "./provider-rows";
import { RequiredLabel } from "./RequiredLabel";
import { SamlSections } from "./SamlSections";
import {
  createSsoApi,
  type SsoProvider,
  type SsoProviderInput,
  type SsoProviderType,
} from "./sso-api";
import { useRoleMapError } from "./use-role-map-error";

function redirectUriOf(
  provider: SsoProvider | null,
  type: SsoProviderType,
  legacyCallback: boolean,
  newRedirectUri: string,
): string {
  if (type === "saml")
    return provider?.redirectUri ?? acsUrlFrom(newRedirectUri);
  return (legacyCallback && provider?.redirectUri) || newRedirectUri;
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
  const [enabled, setEnabled] = useState(provider?.enabled ?? true);
  const [legacyCallback, setLegacyCallback] = useState(
    provider?.legacyCallback ?? false,
  );
  const [fields, setFields] = useState(() => fieldsOf(provider));
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [tried, setTried] = useState(false);

  const isSaml = type === "saml";
  const roleMapError = useRoleMapError(
    envRoleMap || !hasGroups(type) ? "" : fields.role_map,
  );
  const required = requiredFields(type, provider);
  const isMissing = (key: keyof Fields) =>
    required.has(key) && !fields[key].trim();
  const incomplete = !name.trim() || [...required].some(isMissing);
  const form: FormState = {
    fields,
    set: (key, value) => setFields((prev) => ({ ...prev, [key]: value })),
    required,
    errorOf: (key) =>
      tried && isMissing(key) ? t("providers.needed") : undefined,
    reading,
  };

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
  const readMetadata = (url: string) =>
    void fillFrom(
      () => api.readSamlMetadata({ url }),
      t("providers.readMetadataDone"),
      t("providers.readMetadataFailed"),
    );
  const readIssuer = () =>
    void fillFrom(
      () => api.readIssuer(fields.issuer_url.trim(), fields.ca_cert),
      t("providers.readIssuerDone"),
      t("providers.readIssuerFailed"),
    );

  async function save() {
    setTried(true);
    if (incomplete) return;
    if (roleMapError?.blocks) {
      toast.error(roleMapError.text);
      return;
    }
    const input: SsoProviderInput = {
      name: name.trim(),
      type,
      enabled,
      config: configFrom(fields, type),
      ...(provider ? { legacyCallback } : {}),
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
          status={
            tried && incomplete ? (
              <ErrorLine>{t("providers.incomplete")}</ErrorLine>
            ) : undefined
          }
          end={
            <>
              <DocsLink
                core={
                  type === "oidc"
                    ? "singleSignOnOidcFields"
                    : "singleSignOnAddAProvider"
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
        <FormRow
          label={<RequiredLabel>{t("providers.name")}</RequiredLabel>}
          error={tried && !name.trim() ? t("providers.needed") : undefined}
        >
          <Input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={t("providers.namePlaceholder")}
          />
        </FormRow>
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
          <CopyLine
            value={redirectUriOf(
              provider,
              type,
              legacyCallback,
              newRedirectUri,
            )}
          />
        </FormRow>
        {!isSaml && provider?.legacyCallback && (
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

      {isSaml ? (
        <SamlSections
          form={form}
          provider={provider}
          newRedirectUri={newRedirectUri}
          onReadMetadata={readMetadata}
        />
      ) : (
        <ClientSection
          form={form}
          type={type}
          secretStored={!!provider?.hasClientSecret}
          onReadIssuer={readIssuer}
        />
      )}
      {type === "oidc" && <OidcSections form={form} />}

      <AccessSection
        form={form}
        type={type}
        envRoleMap={envRoleMap}
        roleMapError={roleMapError?.text}
      />
    </InlineView>
  );
}
