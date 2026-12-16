import { IconButton } from "@/components/button";
import { useState } from "react";
import { PanePrompt } from "@/components/surface/surface-scope";
import {
  PROMPT_BUTTON,
  PROMPT_DESTRUCTIVE_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "@/components/surface/prompt-styles";
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  ShieldCheckIcon,
} from "@/components/icons";
import { useTranslation } from "react-i18next";
import { copyToClipboard } from "@/lib/clipboard";
import { hostKeyFingerprint } from "@/lib/host-key-fingerprint";

interface HostKeyVerificationDialogProps {
  isOpen: boolean;
  scenario: "new" | "changed";
  ip: string;
  port: number;
  hostname?: string;
  fingerprint: string;
  oldFingerprint?: string;
  keyType: string;
  oldKeyType?: string;
  algorithm: string;
  onAccept: () => void;
  onReject: () => void;
  backgroundColor?: string;
}

function FingerprintRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <p className="text-small text-fg-dim">{label}</p>
      <div className="flex items-stretch gap-2">
        <div className="flex-1 font-mono text-small break-all">{value}</div>
        <IconButton label={t("common.copy")} onClick={onCopy}>
          {copied ? <CheckIcon className="text-ok" /> : <CopyIcon />}
        </IconButton>
      </div>
    </div>
  );
}

export function HostKeyVerificationDialog({
  isOpen,
  scenario,
  ip,
  port,
  hostname,
  fingerprint,
  oldFingerprint,
  onAccept,
  onReject,
  backgroundColor,
}: HostKeyVerificationDialogProps) {
  const { t } = useTranslation();
  const [copiedFingerprint, setCopiedFingerprint] = useState(false);
  const [copiedOldFingerprint, setCopiedOldFingerprint] = useState(false);

  if (!isOpen) return null;

  const copyFingerprint = (text: string, isOld: boolean = false) => {
    copyToClipboard(text);
    if (isOld) {
      setCopiedOldFingerprint(true);
      setTimeout(() => setCopiedOldFingerprint(false), 2000);
    } else {
      setCopiedFingerprint(true);
      setTimeout(() => setCopiedFingerprint(false), 2000);
    }
  };

  const changed = scenario === "changed";
  const newPrint = hostKeyFingerprint(fingerprint);
  const oldPrint = hostKeyFingerprint(oldFingerprint || "");

  return (
    <PanePrompt
      open
      layer="connection"
      backgroundColor={backgroundColor}
      tone={changed ? "destructive" : "default"}
      icon={
        changed ? (
          <AlertIcon className="size-icon" />
        ) : (
          <ShieldCheckIcon className="size-icon" />
        )
      }
      title={
        changed ? t("hostKey.keyChangedWarning") : t("hostKey.verifyNewHost")
      }
      description={
        <span className="font-mono">
          {hostname || ip}:{port}
        </span>
      }
      actions={
        <>
          <button type="button" onClick={onReject} className={PROMPT_BUTTON}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onAccept}
            className={
              changed ? PROMPT_DESTRUCTIVE_BUTTON : PROMPT_PRIMARY_BUTTON
            }
          >
            {changed
              ? t("hostKey.acceptNewKey")
              : t("hostKey.acceptAndContinue")}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {changed ? (
          <>
            <div className="flex items-start gap-3">
              <AlertIcon className="size-icon text-error shrink-0 mt-1" />
              <div>
                <p className="text-normal font-strong text-error">
                  {t("hostKey.securityWarning")}
                </p>
                <p className="text-small text-error mt-1">
                  {t("hostKey.keyChangedDescription")}
                </p>
              </div>
            </div>
            <FingerprintRow
              label={t("hostKey.previousKey")}
              value={oldPrint}
              copied={copiedOldFingerprint}
              onCopy={() => copyFingerprint(oldPrint, true)}
            />
            <FingerprintRow
              label={t("hostKey.newFingerprint")}
              value={newPrint}
              copied={copiedFingerprint}
              onCopy={() => copyFingerprint(newPrint)}
            />
          </>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <ShieldCheckIcon className="size-icon text-accent-brand shrink-0 mt-1" />
              <div>
                <p className="text-normal font-strong">
                  {t("hostKey.firstConnectionTitle")}
                </p>
                <p className="text-small text-fg-dim mt-1">
                  {t("hostKey.firstConnectionDescription")}
                </p>
              </div>
            </div>
            <FingerprintRow
              label={t("hostKey.fingerprint")}
              value={newPrint}
              copied={copiedFingerprint}
              onCopy={() => copyFingerprint(newPrint)}
            />
            <p className="text-small text-fg-dim">
              {t("hostKey.verifyInstructions")}
            </p>
          </>
        )}
      </div>
    </PanePrompt>
  );
}
