import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { useActionSlot } from "@/hooks/use-action-slot";
import { invokeAction } from "@/registry/action-registry";
import { IMPORT_FROM_APP } from "./import-action";

/** Opens the import from a file. Nothing for who may not import. */
export function ImportHostsButton() {
  const { t } = useTranslation();
  const allowed = useActionSlot("hosts.importMenu").some(
    (item) => item.actionId === IMPORT_FROM_APP,
  );
  if (!allowed) return null;
  return (
    <Button onClick={() => void invokeAction(IMPORT_FROM_APP)}>
      {t("hostsPage.import")}
    </Button>
  );
}
