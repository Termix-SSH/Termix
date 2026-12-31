import { useTranslation } from "react-i18next";
import { createHostTemplate } from "@/api/host-templates-api";
import type { Host } from "@/types/ui-types";
import { TemplateNameDialog } from "./TemplateNameDialog";

/** Saves a host's setup as a template. */
export function SaveTemplateDialog({
  host,
  onClose,
}: {
  host: Host;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <TemplateNameDialog
      title={t("hostTemplates.save")}
      description={t("hostTemplates.saveDescription")}
      initial={host.name}
      saved={t("hostTemplates.saved")}
      save={(name) => createHostTemplate(name, Number(host.id))}
      onClose={onClose}
    />
  );
}
