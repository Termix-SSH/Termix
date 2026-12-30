import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { SectionCard } from "@/components/section-card";
import { Textarea } from "@/components/textarea";
import { hasGroups } from "./provider-fields";
import { AreaRow, TextRow, type FormState } from "./provider-rows";
import type { SsoProviderType } from "./sso-api";

/** Who may sign in with the provider, and what their groups give them. */
export function AccessSection({
  form,
  type,
  envRoleMap,
  roleMapError,
}: {
  form: FormState;
  type: SsoProviderType;
  envRoleMap?: string | null;
  roleMapError?: string;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard title={t("providers.sectionAccess")}>
      <AreaRow
        form={form}
        name="allowed_users"
        label={t("fields.allowedUsers")}
        hint={t("fields.allowedUsersDesc")}
        placeholder={"user@example.com\nanother@example.com"}
        rows={3}
      />
      <TextRow
        form={form}
        name="admin_group"
        label={t("fields.adminGroup")}
        hint={t("fields.adminGroupDesc")}
        placeholder="admin"
      />
      {hasGroups(type) && (
        <FormRow
          label={t("fields.roleMap")}
          hint={
            envRoleMap
              ? t("fields.roleMapEnv", { name: "OIDC_ROLE_MAP" })
              : t("fields.roleMapDesc")
          }
          error={roleMapError}
        >
          <Textarea
            value={envRoleMap ?? form.fields.role_map}
            disabled={!!envRoleMap}
            onChange={(e) => form.set("role_map", e.target.value)}
            placeholder="helpdesk:support"
            rows={3}
            className="font-mono resize-y"
          />
        </FormRow>
      )}
      {type !== "saml" && (
        <AreaRow
          form={form}
          name="ca_cert"
          label={t("fields.caCert")}
          hint={t("fields.caCertDesc")}
        />
      )}
    </SectionCard>
  );
}
