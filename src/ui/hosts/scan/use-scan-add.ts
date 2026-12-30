import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { addScannedHosts } from "@/api/host-scan-api";
import { useCredentialOptions } from "@/hosts/editor/use-credential-options";
import { asLocalJob } from "@/jobs";
import { hostsChanged } from "@/lib/change-events";
import { getErrorMessage } from "@/lib/error-message";
import type { ScanRow } from "@/types/host-scan";

/** How the picked machines get saved, and saving them. */
export function useScanAdd(chosen: ScanRow[], onAdded: () => Promise<void>) {
  const { t } = useTranslation();
  const credentials = useCredentialOptions();
  const [folder, setFolder] = useState("");
  const [credentialId, setCredentialId] = useState("none");
  const [username, setUsername] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const credential = credentials.find(({ id }) => id === credentialId);

  const add = async () => {
    setBusy(true);
    try {
      const result = await asLocalJob("jobs.title.hostImport", () =>
        addScannedHosts({
          addresses: chosen.map((row) => row.address),
          folder,
          tags: tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
          credentialId: credential ? Number(credential.id) : null,
          username: username.trim(),
        }),
      );
      const summary = t("networkScanForm.added", { count: result.added });
      if (result.failed)
        toast.error(
          `${summary} ${t("networkScanForm.addFailed", { count: result.failed })}`,
        );
      else toast.success(summary);
      hostsChanged.notify();
      await onAdded();
    } catch (failure) {
      toast.error(getErrorMessage(failure, t("networkScanForm.addError")));
    } finally {
      setBusy(false);
    }
  };

  return {
    credentials,
    credential,
    folder,
    setFolder,
    credentialId,
    setCredentialId,
    username,
    setUsername,
    tags,
    setTags,
    busy,
    add,
  };
}
