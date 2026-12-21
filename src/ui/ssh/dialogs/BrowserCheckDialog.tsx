import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import { LinkExternalIcon, ShieldCheckIcon } from "@/components/icons";
import { Spinner } from "@/components/spinner";
import { useTranslation } from "react-i18next";

interface BrowserCheckDialogProps {
  /** The server's own text, like Tailscale's check mode banner. */
  message: string;
  url: string;
  /** True once the login link was opened. */
  waiting: boolean;
  onOpenUrl: () => void;
  onCancel: () => void;
  backgroundColor?: string;
}

/**
 * The server holds the connection until the user passes a check in a
 * browser (Tailscale SSH check mode). It goes on by itself once they did.
 */
export function BrowserCheckDialog({
  message,
  url,
  waiting,
  onOpenUrl,
  onCancel,
  backgroundColor,
}: BrowserCheckDialogProps) {
  const { t } = useTranslation();
  return (
    <PanePrompt
      open
      layer="connection"
      backgroundColor={backgroundColor}
      icon={<ShieldCheckIcon className="size-icon" />}
      title={t("sshAuth.browserCheckRequired")}
      description={t("sshAuth.browserCheckDescription")}
    >
      <div className="flex flex-col gap-3">
        {message && (
          <p className="text-small text-fg-dim whitespace-pre-wrap break-words">
            {message}
          </p>
        )}
        {waiting && (
          <div className="flex items-center gap-2 text-small text-fg-dim">
            <Spinner decorative />
            <span>{t("sshAuth.browserCheckWaiting")}</span>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={`${PROMPT_BUTTON} sm:mr-auto`}
          >
            {t("common.cancel")}
          </button>
          {url && (
            <button
              type="button"
              onClick={onOpenUrl}
              className={waiting ? PROMPT_BUTTON : PROMPT_PRIMARY_BUTTON}
            >
              <LinkExternalIcon className="size-icon" />
              {t("sshAuth.browserCheckOpen")}
            </button>
          )}
        </div>
      </div>
    </PanePrompt>
  );
}
