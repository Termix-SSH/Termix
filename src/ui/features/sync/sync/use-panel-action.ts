import { useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";

/** Runs what a button does, says which one is busy and when it failed. */
export function usePanelAction() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
    } catch {
      toast.error(t("sync.actionFailed"));
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}
