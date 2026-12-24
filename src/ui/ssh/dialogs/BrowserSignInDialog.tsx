import { IconButton } from "@/components/button";
import { useState } from "react";
import { Input } from "@/components/input.tsx";
import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import {
  CheckIcon,
  CopyIcon,
  LinkExternalIcon,
  ShieldCheckIcon,
} from "@/components/icons";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/clipboard";

interface BrowserSignInDialogProps {
  isOpen: boolean;
  /** Who is asking, e.g. the product name of an SSH gateway. */
  label: string;
  url: string;
  /** A code to compare in the browser; "N/A" or empty hides it. */
  code: string;
  onContinue: () => void;
  onCancel: () => void;
  onOpenUrl: () => void;
  backgroundColor?: string;
}

/**
 * A keyboard-interactive round finished in a browser: open the URL, compare
 * the code there, then continue.
 */
export function BrowserSignInDialog({
  isOpen,
  label,
  url,
  code,
  onContinue,
  onCancel,
  onOpenUrl,
  backgroundColor,
}: BrowserSignInDialogProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopyUrl = async () => {
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopied(true);
      toast.success(t("common.copied"));
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(t("common.copyFailed"));
    }
  };

  return (
    <PanePrompt
      open
      layer="connection"
      backgroundColor={backgroundColor}
      icon={<ShieldCheckIcon className="size-icon" />}
      title={t("sshAuth.browserSignInRequired", { provider: label })}
    >
      <div className="flex flex-col gap-3">
        {code && code !== "N/A" && (
          <div className="flex flex-col gap-1">
            <p className="text-small text-fg-dim">
              {t("sshAuth.browserSignInCode")}
            </p>
            <div className="py-2 text-center">
              <div className="text-title font-mono font-strong text-link">
                {code}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <p className="text-small text-fg-dim">
            {t("sshAuth.browserSignInUrl")}
          </p>
          <div className="flex gap-2">
            <Input
              aria-label={t("sshAuth.browserSignInUrl")}
              type="text"
              value={url}
              readOnly
              className="text-small font-mono flex-1"
            />
            <IconButton label={t("common.copy")} onClick={handleCopyUrl}>
              {copied ? <CheckIcon className="text-ok" /> : <CopyIcon />}
            </IconButton>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={`${PROMPT_BUTTON} sm:me-auto`}
          >
            {t("common.cancel")}
          </button>
          <button type="button" onClick={onContinue} className={PROMPT_BUTTON}>
            {t("sshAuth.browserSignInContinue")}
          </button>
          <button
            type="button"
            onClick={onOpenUrl}
            className={PROMPT_PRIMARY_BUTTON}
          >
            <LinkExternalIcon className="size-icon" />
            {t("sshAuth.browserSignInOpen")}
          </button>
        </div>
      </div>
    </PanePrompt>
  );
}
