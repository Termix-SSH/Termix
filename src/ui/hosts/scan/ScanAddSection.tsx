import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Field, SelectField, TextField } from "@/components/form-fields";
import { ServerIcon } from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import { useFolderOptions } from "@/hosts/editor/use-folder-options";
import { FolderPathPicker } from "@/hosts/FolderPathPicker";
import { useShellController } from "@/shell/controller/shell-context";
import type { useScanAdd } from "./use-scan-add";

/** Folder, sign in and tags for the machines being added. */
export function ScanAddSection({
  form,
  count,
}: {
  form: ReturnType<typeof useScanAdd>;
  count: number;
}) {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  const { folderPaths, folderMeta } = useFolderOptions(hosts.list);
  const { credentials, credential } = form;
  return (
    <SectionCard title={t("networkScanForm.addTitle")} icon={<ServerIcon />}>
      <Field label={t("networkScanForm.folder")}>
        <FolderPathPicker
          value={form.folder}
          onChange={form.setFolder}
          folderPaths={folderPaths}
          folderMeta={folderMeta}
        />
      </Field>
      <SelectField
        label={t("networkScanForm.credential")}
        hint={t("networkScanForm.credentialHint")}
        value={form.credentialId}
        onChange={form.setCredentialId}
        options={[
          { value: "none", label: t("networkScanForm.noCredential") },
          ...credentials.map(({ id, name }) => ({ value: id, label: name })),
        ]}
      />
      <TextField
        label={t("networkScanForm.username")}
        placeholder={credential ? credential.username || undefined : "root"}
        value={form.username}
        onChange={form.setUsername}
      />
      <TextField
        label={t("networkScanForm.tags")}
        hint={t("networkScanForm.tagsHint")}
        value={form.tags}
        onChange={form.setTags}
      />
      <div>
        <Button
          variant="primary"
          busy={form.busy}
          disabled={!count}
          onClick={() => void form.add()}
        >
          {t("networkScanForm.add", { count })}
        </Button>
      </div>
    </SectionCard>
  );
}
