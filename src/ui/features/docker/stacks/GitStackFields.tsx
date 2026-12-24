import React from "react";
import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { CredentialSelect } from "./CredentialSelect";
import { credentialKindFor } from "./git-credentials";

export interface GitForm {
  url: string;
  branch: string;
  composePath: string;
  credentialId: string;
}

export const EMPTY_GIT_FORM: GitForm = {
  url: "",
  branch: "",
  composePath: "",
  credentialId: "",
};

/** The repository part of a new stack. */
export function GitStackFields({
  value,
  onChange,
}: {
  value: GitForm;
  onChange: (value: GitForm) => void;
}) {
  const { t } = useTranslation();
  const id = React.useId();
  const set = (patch: Partial<GitForm>) => onChange({ ...value, ...patch });

  return (
    <>
      <FormRow
        label={t("docker.stacks.git.url")}
        htmlFor={`${id}-url`}
        hint={t("docker.stacks.git.urlHint")}
      >
        <Input
          id={`${id}-url`}
          value={value.url}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          placeholder="https://github.com/you/app.git"
          onChange={(event) =>
            set({
              url: event.target.value,
              // A token does not work for ssh, nor a key for https.
              credentialId:
                credentialKindFor(event.target.value) ===
                credentialKindFor(value.url)
                  ? value.credentialId
                  : "",
            })
          }
        />
      </FormRow>
      <FormRow
        label={t("docker.stacks.git.branch")}
        htmlFor={`${id}-branch`}
        hint={t("docker.stacks.git.branchHint")}
      >
        <Input
          id={`${id}-branch`}
          value={value.branch}
          spellCheck={false}
          className="font-mono"
          placeholder="main"
          onChange={(event) => set({ branch: event.target.value })}
        />
      </FormRow>
      <FormRow
        label={t("docker.stacks.git.path")}
        htmlFor={`${id}-path`}
        hint={t("docker.stacks.git.pathHint")}
      >
        <Input
          id={`${id}-path`}
          value={value.composePath}
          spellCheck={false}
          className="font-mono"
          placeholder="compose.yaml"
          onChange={(event) => set({ composePath: event.target.value })}
        />
      </FormRow>
      <CredentialSelect
        kind={credentialKindFor(value.url)}
        value={value.credentialId}
        onChange={(credentialId) => set({ credentialId })}
      />
    </>
  );
}
