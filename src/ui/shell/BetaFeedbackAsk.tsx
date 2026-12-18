import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { APP_VERSION } from "@/lib/app-version";
import { reportBetaFeedbackUrl } from "@/lib/issue-url";

const KEY = "termix-beta-ask";
const WAIT = 2 * 24 * 60 * 60 * 1000;

type AskState = { base: string; firstSeen: number; asked: boolean };

/**
 * Beta builds ask for feedback once per coming version, two days after the
 * first beta of it was opened here. Returns the state to save and whether to
 * ask now.
 */
export function betaAsk(
  version: string | undefined,
  saved: AskState | null,
  now: number,
): { state: AskState | null; ask: boolean } {
  const match = /^(\d+\.\d+\.\d+)-beta\.\d+$/.exec(version ?? "");
  if (!match) return { state: null, ask: false };
  const base = match[1];
  if (!saved || saved.base !== base || !Number.isFinite(saved.firstSeen)) {
    return { state: { base, firstSeen: now, asked: false }, ask: false };
  }
  if (saved.asked || now - saved.firstSeen < WAIT) {
    return { state: saved, ask: false };
  }
  return { state: { ...saved, asked: true }, ask: true };
}

function read(): AskState | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

function save(state: AskState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Without storage it simply never asks.
  }
}

export function BetaFeedbackAsk() {
  const { t } = useTranslation();
  useEffect(() => {
    const { state, ask } = betaAsk(APP_VERSION, read(), Date.now());
    if (!state) return;
    save(state);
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
