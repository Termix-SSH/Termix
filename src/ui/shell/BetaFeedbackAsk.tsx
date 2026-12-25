import { readLocalJson, saveLocalJson } from "@/lib/local-storage";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { APP_VERSION } from "@/lib/app-version";
import { reportBetaFeedbackUrl } from "@/lib/issue-url";
import { betaAsk } from "@/shell/beta-ask";

const KEY = "termix-beta-ask";
export type AskState = { base: string; firstSeen: number; asked: boolean };

export function BetaFeedbackAsk() {
  const { t } = useTranslation();
  useEffect(() => {
    const { state, ask } = betaAsk(
      APP_VERSION,
      readLocalJson(KEY) as AskState | null,
      Date.now(),
    );
    if (!state) return;
    saveLocalJson(KEY, state);
    if (!ask) return;
    toast(t("settings.updates.askTitle"), {
      description: t("settings.updates.askBody"),
      duration: 30000,
      action: {
        label: t("settings.updates.sendFeedback"),
        onClick: () =>
          window.open(
            reportBetaFeedbackUrl(APP_VERSION),
            "_blank",
            "noopener,noreferrer",
          ),
      },
    });
  }, [t]);
  return null;
}
