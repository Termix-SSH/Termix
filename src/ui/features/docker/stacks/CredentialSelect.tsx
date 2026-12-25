import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { Select } from "@/components/select";
import { useGitCredentials } from "./git-credentials";

const NONE = "none";

/** The saved credential a Git stack uses, or none. */
export function CredentialSelect({
  kind,
  value,
  onChange,
}: {
  kind: "password" | "key" | null;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const credentials = useGitCredentials(kind);
  return (
    <FormRow
      label={t("docker.stacks.git.credential")}
      hint={
        kind === "key"
          ? t("docker.stacks.git.keyHint")
          : t("docker.stacks.git.tokenHint")
      }
    >
      <Select
        value={value || NONE}
        onValueChange={(next) => onChange(next === NONE ? "" : next)}
        options={[
          { value: NONE, label: t("docker.stacks.git.noCredential") },
          ...credentials.map((item) => ({
            value: item.id,
            label: item.label,
          })),
        ]}
      />
    </FormRow>
  );
}
