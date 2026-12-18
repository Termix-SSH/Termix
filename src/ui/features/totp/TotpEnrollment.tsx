import { useEffect, useState } from "react";
import { CheckCircleIcon, CopyIcon, XIcon } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { copyToClipboard } from "@/lib/clipboard";
import { usePluginApi, useTranslation } from "@/app-api";
import { apiErrorMessage } from "./totp-input";
import { docsUrl } from "@/lib/docs";

import { kit } from "@/components/kit-looks";
type Step = "idle" | "setup" | "verify" | "backup";

interface SetupResponse {
  secret: string;
  qr_code: string;
  additional?: boolean;
}

const accentButton = `text-small text-accent hover:text-accent ${kit.pickedColor} ${kit.hoverSelected}`;
const destructiveButton = `text-small text-error hover:text-error ${kit.errorColor}`;
const box = `p-3 flex flex-col gap-3 ${kit.hoverFill} ${kit.lineBox}`;
const boxTitle = "text-small font-strong text-fg-dim";

/** Settings > Security: turn TOTP on and off, add devices, backup codes. */
export function TotpEnrollment() {
  const { t } = useTranslation();
  const api = usePluginApi();
  const [enabled, setEnabled] = useState(false);
  const [step, setStep] = useState<Step>("idle");
  const [qrCode, setQrCode] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [showDisable, setShowDisable] = useState(false);
  const [disableInput, setDisableInput] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [addInput, setAddInput] = useState("");
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    api
      .get<{ enabled: boolean }>("status")
      .then(({ data }) => setEnabled(!!data.enabled))
      .catch(() => {});
  }, [api]);

  async function startSetup() {
    setLoading(true);
    try {
      const { data } = await api.post<SetupResponse>("setup", {});
      setQrCode(data.qr_code);
      setSecret(data.secret);
      setCode("");
      setStep("setup");
    } catch {
      toast.error(t("enrollment.setupFailed"));
    } finally {
      setLoading(false);
    }
  }

  async function addAuthenticator() {
    if (!addInput) {
      toast.error(t("enrollment.codeRequired"));
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post<SetupResponse>("setup", {
        credential: addInput,
      });
      setQrCode(data.qr_code);
      setSecret(data.secret);
      setAdding(true);
      setShowAdd(false);
      setAddInput("");
      setStep("setup");
    } catch (e) {
      toast.error(apiErrorMessage(e, t("enrollment.addFailed")));
    } finally {
      setLoading(false);
    }
  }

  async function verify() {
    if (code.length !== 6) {
      toast.error(t("enrollment.enter6Digits"));
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post<{ backup_codes?: string[] }>("enable", {
        totp_code: code,
      });
      setBackupCodes(data.backup_codes ?? []);
      setEnabled(true);
      setStep("backup");
      toast.success(t("enrollment.enabledSuccess"));
    } catch (e) {
      toast.error(apiErrorMessage(e, t("enrollment.invalidCode")));
    } finally {
      setLoading(false);
    }
  }

  async function disable() {
    if (!disableInput) {
      toast.error(t("enrollment.codeRequired"));
      return;
    }
    setLoading(true);
    try {
      await api.post("disable", { totp_code: disableInput });
      setEnabled(false);
      setShowDisable(false);
      setDisableInput("");
      toast.success(t("enrollment.disabledSuccess"));
    } catch (e) {
      toast.error(apiErrorMessage(e, t("enrollment.disableFailed")));
    } finally {
      setLoading(false);
    }
  }

  function downloadBackupCodes() {
    const blob = new Blob([backupCodes.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "termix-backup-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="text-small font-strong">
              {t("enrollment.title")}
            </span>
            <a
              href={docsUrl("totpGuide")}
              target="_blank"
              rel="noreferrer"
              className="text-small text-accent hover:underline"
            >
              {t("enrollment.docs")}
            </a>
          </div>
          <span className="text-small text-fg-dim">
            {enabled ? t("enrollment.on") : t("enrollment.off")}
          </span>
        </div>
        {enabled ? (
          <div className="ml-3 flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              className={`h-control ${accentButton}`}
              onClick={() => setShowAdd((open) => !open)}
              disabled={loading || step !== "idle"}
            >
              {t("enrollment.addDevice")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={`h-control ${destructiveButton}`}
              onClick={() => setShowDisable((open) => !open)}
            >
              {t("enrollment.disable")}
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className={`shrink-0 ml-3 h-control ${accentButton}`}
            onClick={startSetup}
            disabled={loading || step !== "idle"}
          >
            {t("enrollment.enable")}
          </Button>
        )}
      </div>

      {enabled && showAdd && (
        <div className={box}>
          <span className={boxTitle}>{t("enrollment.addTitle")}</span>
          <span className="text-small text-fg-dim">
            {t("enrollment.addDescription")}
          </span>
          <Input
            placeholder={t("enrollment.codePlaceholder")}
            value={addInput}
            onChange={(e) => setAddInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addAuthenticator()}
            className="text-normal"
          />
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 text-small"
              onClick={() => {
                setShowAdd(false);
                setAddInput("");
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={`flex-1 ${accentButton}`}
              onClick={addAuthenticator}
              disabled={loading}
            >
              {t("common.continue")}
            </Button>
          </div>
        </div>
      )}

      {enabled && showDisable && (
        <div className={box}>
          <span className={boxTitle}>{t("enrollment.disableTitle")}</span>
          <Input
            placeholder={t("enrollment.codePlaceholder")}
            value={disableInput}
            onChange={(e) => setDisableInput(e.target.value)}
            className="text-normal"
          />
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 text-small"
              onClick={() => {
                setShowDisable(false);
                setDisableInput("");
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={`flex-1 ${destructiveButton}`}
              onClick={disable}
              disabled={loading}
            >
              {t("enrollment.disableTitle")}
            </Button>
          </div>
        </div>
      )}

      {step === "setup" && (
        <div className={box}>
          <div className="flex items-center justify-between">
            <span className={boxTitle}>{t("enrollment.setupTitle")}</span>
            <button
              onClick={() => {
                setStep("idle");
                setAdding(false);
              }}
              className="text-fg-dim hover:text-fg"
            >
              <XIcon className="size-icon" />
            </button>
          </div>
          <div
            className={`flex items-center justify-center p-3 ${kit.content} ${kit.lineBox}`}
          >
            {qrCode ? (
              <img
                src={qrCode}
                alt={t("enrollment.qrCode")}
                className="size-form-label"
              />
            ) : (
              <div
                className={`size-compact-list flex items-center justify-center text-small text-fg-dim ${kit.hoverFill}`}
              >
                {t("enrollment.qrCode")}
              </div>
            )}
          </div>
          <div
            className={`flex items-center gap-2 px-2 py-1 ${kit.hoverFill} ${kit.lineBox}`}
          >
            <span className="text-small font-mono flex-1 select-all truncate">
              {secret}
            </span>
            <button
              onClick={() => {
                copyToClipboard(secret);
                toast.info(t("enrollment.secretCopied"));
              }}
              className="text-fg-dim hover:text-accent shrink-0"
            >
              <CopyIcon className="size-icon" />
            </button>
          </div>
          <span className="text-small text-fg-dim text-center">
            {t(
              adding
                ? "enrollment.addScanInstructions"
                : "enrollment.instructions",
            )}
          </span>
          <Button
            variant="outline"
            size="sm"
            className={accentButton}
            onClick={() => {
              if (adding) {
                setAdding(false);
                setStep("idle");
                toast.success(t("enrollment.addSuccess"));
              } else {
                setStep("verify");
              }
            }}
          >
            {t(adding ? "enrollment.done" : "enrollment.continueVerify")}
          </Button>
        </div>
      )}

      {!enabled && step === "verify" && (
        <div className={box}>
          <div className="flex items-center justify-between">
            <span className={boxTitle}>{t("enrollment.verifyTitle")}</span>
            <button
              onClick={() => setStep("setup")}
              className="text-fg-dim hover:text-fg"
            >
              <XIcon className="size-icon" />
            </button>
          </div>
          <Input
            placeholder="000000"
            value={code}
            onChange={(e) =>
              setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
            }
            onKeyDown={(e) => e.key === "Enter" && verify()}
            className="text-center font-mono text-large h-action-row"
            maxLength={6}
          />
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 text-small"
              onClick={() => setStep("setup")}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={`flex-1 ${accentButton}`}
              onClick={verify}
              disabled={loading || code.length !== 6}
            >
              <CheckCircleIcon className="size-icon" />
              {t("enrollment.verify")}
            </Button>
          </div>
        </div>
      )}

      {step === "backup" && backupCodes.length > 0 && (
        <div className={box}>
          <span className={boxTitle}>{t("enrollment.backupTitle")}</span>
          <div className="grid grid-cols-2 gap-1">
            {backupCodes.map((backupCode) => (
              <span
                key={backupCode}
                className={`text-small font-mono px-2 py-1 text-center ${kit.hoverFill} ${kit.lineBox}`}
              >
                {backupCode}
              </span>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            className={accentButton}
            onClick={downloadBackupCodes}
          >
            {t("enrollment.downloadBackup")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-small"
            onClick={() => setStep("idle")}
          >
            {t("enrollment.done")}
          </Button>
        </div>
      )}
    </div>
  );
}
