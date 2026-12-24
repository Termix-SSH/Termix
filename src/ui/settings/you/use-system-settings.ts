import React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { desktopBridge } from "@/lib/desktop-bridge";
import type {
  DesktopSystemChanges,
  DesktopSystemFeatures,
} from "@/types/desktop-bridge";

export interface SystemSettings {
  features: DesktopSystemFeatures | null;
  change: (changes: DesktopSystemChanges) => Promise<void>;
}

/** What the desktop app's system features do on this computer. */
export function useSystemSettings(): SystemSettings {
  const { t } = useTranslation();
  const [features, setFeatures] = React.useState<DesktopSystemFeatures | null>(
    null,
  );

  React.useEffect(() => {
    desktopBridge()
      ?.system?.get()
      .then(setFeatures)
      .catch(() => setFeatures(null));
  }, []);

  const change = async (changes: DesktopSystemChanges) => {
    try {
      const next = await desktopBridge()?.system?.set(changes);
      if (next) setFeatures(next);
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };
  return { features, change };
}
