import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { FormFooter, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { InlineView } from "@/components/surface/surface-scope";
import { getErrorMessage } from "@/lib/error-message";
import { CheckLine } from "../registry/LoginFields";
import { useDockerApi } from "../docker-api";
import type { StackGit } from "../types";
import { CredentialSelect } from "./CredentialSelect";
import { credentialKindFor } from "./git-credentials";

/** The branch, login and update check of a Git stack. */
export function GitSettings({
  open,
  onOpenChange,
  sessionId,
  name,
  git,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  name: string;
  git: StackGit;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const id = React.useId();
  const [branch, setBranch] = React.useState(git.branch);
  const [credentialId, setCredentialId] = React.useState("");
  const [checkUpdates, setCheckUpdates] = React.useState(git.checkUpdates);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setBranch(git.branch);
    setCredentialId(git.credentialId ? String(git.credentialId) : "");
    setCheckUpdates(git.checkUpdates);
  }, [open, git.branch, git.credentialId, git.checkUpdates]);

  const save = async () => {
    setSaving(true);
    try {
      const next = credentialId ? Number(credentialId) : null;
      await docker.saveStackGit(sessionId, name, {
        branch: branch.trim(),
        checkUpdates,
        ...(next !== git.credentialId ? { credentialId: next } : {}),
      });
      toast.success(t("docker.stacks.git.saved"));
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.git.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={t("docker.stacks.git.settings")}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSave={() => void save()}
          saveLabel={t("common.save")}
          cancelLabel={t("common.cancel")}
          saving={saving}
          disabled={!branch.trim()}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <FormRow
          label={t("docker.stacks.git.url")}
          hint={t("docker.stacks.git.urlFixed")}
        >
          <span className="truncate font-mono text-small text-fg-dim">
            {git.url}
          </span>
        </FormRow>
        <FormRow label={t("docker.stacks.git.branch")} htmlFor={`${id}-branch`}>
          <Input
            id={`${id}-branch`}
            value={branch}
            spellCheck={false}
            className="font-mono"
            onChange={(event) => setBranch(event.target.value)}
          />
        </FormRow>
        <CredentialSelect
          kind={credentialKindFor(git.url)}
          value={credentialId}
          onChange={setCredentialId}
        />
        <FormRow label="">
          <CheckLine checked={checkUpdates} onChange={setCheckUpdates}>
            {t("docker.stacks.git.autoCheck")}
          </CheckLine>
        </FormRow>
      </div>
    </InlineView>
  );
}
