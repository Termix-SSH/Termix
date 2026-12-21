import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import {
  AlertIcon,
  LinkExternalIcon,
  ShieldCheckIcon,
} from "@/components/icons";
import { Spinner } from "@/components/spinner";
import { useTranslation } from "@/app-api";

export type SignInStage =
  "chooser" | "waiting" | "authenticating" | "completed" | "error";

export interface SignInProvider {
  alias: string;
  issuer: string;
}

interface OpksshDialogProps {
  authUrl: string;
  stage: SignInStage;
  error?: string;
  providers?: SignInProvider[];
  onCancel: () => void;
  onOpenUrl: () => void;
  onSelectProvider: (alias: string) => void;
  backgroundColor?: string;
}

function providerName(alias: string): string {
  return alias.charAt(0).toUpperCase() + alias.slice(1);
}

/** The browser sign-in the terminal shows while OPKSSH waits. */
export function OpksshDialog({
  authUrl,
  stage,
  error,
  providers,
  onCancel,
  onOpenUrl,
  onSelectProvider,
  backgroundColor,
}: OpksshDialogProps) {
  const { t } = useTranslation();
  const showError = stage === "error" && !!error;
  const busy = stage === "waiting" || stage === "authenticating";
  const canCancel = stage === "chooser" || busy || showError;

  return (
    <PanePrompt
      open
      layer="connection"
      backgroundColor={backgroundColor}
      tone={showError ? "destructive" : "default"}
      icon={
        showError ? (
          <AlertIcon className="size-icon" />
        ) : (
          <ShieldCheckIcon className="size-icon" />
        )
      }
      title={t("dialog.title")}
      description={stage === "chooser" ? t("dialog.description") : undefined}
    >
      <div className="flex flex-col gap-3">
        {stage === "chooser" &&
          (providers && providers.length > 0 ? (
            <div className="flex flex-col gap-2">
              {providers.map((provider) => (
                <button
                  key={provider.alias}
                  type="button"
                  onClick={() => onSelectProvider(provider.alias)}
                  className={`${PROMPT_PRIMARY_BUTTON} w-full`}
                >
                  <LinkExternalIcon className="size-icon" />
                  {t("dialog.signInWith", {
                    provider: providerName(provider.alias),
                  })}
                </button>
              ))}
            </div>
          ) : authUrl ? (
            <button
              type="button"
              onClick={onOpenUrl}
              className={`${PROMPT_PRIMARY_BUTTON} w-full`}
            >
              <LinkExternalIcon className="size-icon" />
              {t("dialog.openBrowser")}
            </button>
          ) : null)}

        {busy && (
          <div className="flex items-center gap-2 text-small text-fg-dim">
            <Spinner decorative />
            <span>
              {stage === "waiting"
                ? t("dialog.waiting")
                : t("dialog.authenticating")}
            </span>
          </div>
        )}

        {showError && (
          <p className="text-small text-error whitespace-pre-wrap break-words">
            {error}
          </p>
        )}

        {canCancel && (
          <div className="flex justify-end">
            <button type="button" onClick={onCancel} className={PROMPT_BUTTON}>
              {showError ? t("common.close") : t("common.cancel")}
            </button>
          </div>
        )}
      </div>
    </PanePrompt>
  );
}
