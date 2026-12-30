import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { CopyLine } from "@/components/copy-line";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { acsUrlFrom } from "./provider-fields";
import { AreaRow, SwitchRow, TextRow, type FormState } from "./provider-rows";
import type { SsoProvider } from "./sso-api";

/** What only a SAML provider asks for. */
export function SamlSections({
  form,
  provider,
  newRedirectUri,
  onReadMetadata,
}: {
  form: FormState;
  provider: SsoProvider | null;
  newRedirectUri: string;
  onReadMetadata: (url: string) => void;
}) {
  const { t } = useTranslation();
  const [metadataUrl, setMetadataUrl] = useState("");
  return (
    <>
      <SectionCard title={t("providers.sectionIdp")}>
        <FormRow
          label={t("fields.samlMetadata")}
          hint={t("fields.samlMetadataDesc")}
        >
          <div className="flex gap-2">
            <Input
              value={metadataUrl}
              onChange={(event) => setMetadataUrl(event.target.value)}
              placeholder="https://idp.example/metadata.xml"
            />
            <Button
              className="shrink-0"
              busy={form.reading}
              disabled={!metadataUrl.trim()}
              onClick={() => onReadMetadata(metadataUrl.trim())}
            >
              {t("providers.readMetadata")}
            </Button>
          </div>
        </FormRow>
        <TextRow
          form={form}
          name="saml_entry_point"
          label={t("fields.samlEntryPoint")}
          placeholder="https://idp.example/saml/sso"
          hint={t("fields.samlEntryPointDesc")}
        />
        <TextRow
          form={form}
          name="saml_idp_issuer"
          label={t("fields.samlIdpIssuer")}
          placeholder="https://idp.example/saml"
          hint={t("fields.samlIdpIssuerDesc")}
        />
        <AreaRow
          form={form}
          name="saml_idp_cert"
          label={t("fields.samlIdpCert")}
          hint={t("fields.samlIdpCertDesc")}
        />
      </SectionCard>

      <SectionCard title={t("providers.sectionServer")}>
        <TextRow
          form={form}
          name="saml_sp_entity_id"
          label={t("providers.entityId")}
          placeholder={
            provider?.samlEntityId ??
            acsUrlFrom(newRedirectUri).replace(/\/acs$/, "/metadata")
          }
          hint={t("providers.entityIdDesc")}
        />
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
        <TextRow
          form={form}
          name="saml_nameid_format"
          label={t("fields.samlNameIdFormat")}
          placeholder="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
          hint={t("fields.samlNameIdFormatDesc")}
        />
        <SwitchRow
          form={form}
          name="saml_want_response_signed"
          label={t("fields.samlWantResponseSigned")}
          hint={t("fields.samlWantResponseSignedDesc")}
        />
        <AreaRow
          form={form}
          name="saml_sp_private_key"
          label={t("fields.samlSpKey")}
          placeholder={
            "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
          }
          rows={3}
          hint={
            provider?.hasSpPrivateKey
              ? t("fields.samlSpKeyKeep")
              : t("fields.samlSpKeyDesc")
          }
        />
        <AreaRow
          form={form}
          name="saml_sp_cert"
          label={t("fields.samlSpCert")}
          hint={t("fields.samlSpCertDesc")}
        />
      </SectionCard>

      <SectionCard title={t("providers.sectionAttributes")}>
        <TextRow
          form={form}
          name="saml_identifier_attr"
          label={t("fields.samlIdentifierAttr")}
          placeholder="NameID"
          hint={t("fields.samlIdentifierAttrDesc")}
        />
        <TextRow
          form={form}
          name="saml_email_attr"
          label={t("fields.samlEmailAttr")}
          placeholder="email"
          hint={t("fields.samlAttrDesc")}
        />
        <TextRow
          form={form}
          name="saml_name_attr"
          label={t("fields.samlNameAttr")}
          placeholder="uid"
          hint={t("fields.samlAttrDesc")}
        />
        <TextRow
          form={form}
          name="saml_groups_attr"
          label={t("fields.samlGroupsAttr")}
          placeholder="groups"
          hint={t("fields.samlAttrDesc")}
        />
      </SectionCard>
    </>
  );
}
