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
import { useTranslation } from "react-i18next";

export type SignInStage =
  "chooser" | "waiting" | "authenticating" | "completed" | "error";

export interface SignInProvider {
  alias: string;
  issuer: string;
}

interface IdpSignInDialogProps {
  authUrl: string;
  stage: SignInStage;
  error?: string;
  /** More than one identity provider to choose from. */
  providers?: SignInProvider[];
  title: string;
  description: string;
  openLabel: string;
  signInWithLabel?: (provider: string) => string;
  waitingLabel: string;
  authenticatingLabel: string;
  onCancel: () => void;
  onOpenUrl: () => void;
  onSelectProvider?: (alias: string) => void;
  backgroundColor?: string;
}

function providerName(alias: string): string {
  return alias.charAt(0).toUpperCase() + alias.slice(1);
}

/**
 * The identity provider sign-in a terminal shows while the server waits for
 * the browser to come back (OPKSSH and SSH certificates).
 */
export function IdpSignInDialog({
  authUrl,
  stage,
  error,
  providers,
  title,
  description,
  openLabel,
  signInWithLabel,
  waitingLabel,
  authenticatingLabel,
  onCancel,
  onOpenUrl,
  onSelectProvider,
  backgroundColor,
}: IdpSignInDialogProps) {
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
      title={title}
      description={stage === "chooser" ? description : undefined}
    >
      <div className="flex flex-col gap-3">
        {stage === "chooser" &&
          (providers && providers.length > 0 ? (
            <div className="flex flex-col gap-2">
              {providers.map((provider) => (
                <button
                  key={provider.alias}
                  type="button"
                  onClick={() => onSelectProvider?.(provider.alias)}
                  className={`${PROMPT_PRIMARY_BUTTON} w-full`}
                >
                  <LinkExternalIcon className="size-icon" />
                  {signInWithLabel?.(providerName(provider.alias))}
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
              {openLabel}
            </button>
          ) : null)}

        {busy && (
          <div className="flex items-center gap-2 text-small text-fg-dim">
            <Spinner decorative />
            <span>
              {stage === "waiting" ? waitingLabel : authenticatingLabel}
            </span>
          </div>
        )}

        {showError && (
          <p className="text-small text-error whitespace-pre-wrap break-words">
            {error}
          </p>
        )}

        {canCancel && (
          <div className="flex flex-wrap justify-end gap-2">
            {/* The browser may have blocked the window, or it was closed. */}
            {stage === "waiting" && authUrl && (
              <button
                type="button"
                onClick={onOpenUrl}
                className={PROMPT_BUTTON}
              >
                <LinkExternalIcon className="size-icon" />
                {openLabel}
              </button>
            )}
            <button type="button" onClick={onCancel} className={PROMPT_BUTTON}>
              {showError ? t("common.close") : t("common.cancel")}
            </button>
          </div>
        )}
      </div>
    </PanePrompt>
  );
}
