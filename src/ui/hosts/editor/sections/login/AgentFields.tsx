import { useId } from "react";
import { useTranslation } from "react-i18next";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import type { HostFormState } from "../../use-host-form";

export function AgentFields({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const { form, setField } = state;
  const ids = useId();
  return (
    <>
      <FormRow
        label={t("hosts.agentSocketPathLabel")}
        htmlFor={`${ids}-sock`}
        hint={t("hosts.agentSocketPathHint")}
      >
        <Input
          id={`${ids}-sock`}
          placeholder={t("hosts.agentSocketPathPlaceholder")}
          value={form.agentSocketPath}
          onChange={(event) => setField("agentSocketPath", event.target.value)}
        />
      </FormRow>
      <FormRow
        label={t("hosts.agentIdentityLabel")}
        htmlFor={`${ids}-ident`}
        hint={t("hosts.agentIdentityHint")}
      >
        <Input
          id={`${ids}-ident`}
          placeholder={t("hosts.agentIdentityPlaceholder")}
          value={form.agentIdentity}
          onChange={(event) => setField("agentIdentity", event.target.value)}
        />
      </FormRow>
    </>
  );
}
