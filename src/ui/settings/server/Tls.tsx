import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { Textarea } from "@/components/textarea";
import { Facts } from "@/components/panel-layout";
import {
  getTlsStatus,
  uploadTlsCertificate,
  type TlsStatus,
} from "@/api/tls-api";
import { Muted, SettingRow } from "../parts";

type CertState = "none" | "valid" | "expiring" | "expired";

const DAY_MS = 86_400_000;

export function certState(
  status: TlsStatus | null,
  now = Date.now(),
): CertState {
  const cert = status?.certificate;
  if (!cert) return "none";
  const left = new Date(cert.notAfter).getTime() - now;
  if (left <= 0) return "expired";
  if (left < 30 * DAY_MS) return "expiring";
  return "valid";
}

const STATE_BADGE = {
  none: "neutral",
  valid: "ok",
  expiring: "warn",
  expired: "error",
} as const;

const STATE_LABEL: Record<CertState, string> = {
  none: "admin.sslCertStatusNone",
  valid: "admin.sslCertStatusValid",
  expiring: "admin.sslCertStatusExpiring",
  expired: "admin.sslCertStatusExpired",
};

function errorText(error: unknown, fallback: string): string {
  return (
    (error as { response?: { data?: { error?: string } } }).response?.data
      ?.error || fallback
  );
}

/** The HTTPS certificate the server uses, and a form to put a new one. */
export function Tls() {
  const { t } = useTranslation();
  const [status, setStatus] = React.useState<TlsStatus | null>(null);
  const [cert, setCert] = React.useState("");
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    getTlsStatus()
      .then(setStatus)
      .catch(() => {});
  }, []);

  const upload = async () => {
    if (!cert.trim() || !key.trim()) {
      toast.error(t("admin.sslManualRequiresFields"));
      return;
    }
    setBusy(true);
    try {
      const answer = await uploadTlsCertificate({
        certificate: cert,
        privateKey: key,
      });
      setStatus(answer);
      setCert("");
      setKey("");
      toast.success(t("admin.sslManualUploadSuccess"));
      if (answer.reloadMessage) toast.info(answer.reloadMessage);
    } catch (error) {
      toast.error(errorText(error, t("admin.sslManualUploadFailed")));
    } finally {
      setBusy(false);
    }
  };

  const info = status?.certificate ?? null;
  const state = certState(status);
  const expiry = info ? new Date(info.notAfter).toLocaleDateString() : "";

  return (
    <SettingRow
      id="security.tls"
      label={t("admin.sectionSsl")}
      hint={
        <>
          {t("admin.sslDescription")}{" "}
          <DocsLink core="https">{t("admin.sslDocsLink")}</DocsLink>
        </>
      }
      wide
    >
      <div className="flex flex-wrap items-center gap-2 text-normal">
        <Badge variant={STATE_BADGE[state]}>{t(STATE_LABEL[state])}</Badge>
        {info && (
          <Facts className="text-fg-dim">
            {t("admin.sslNames", { names: info.names.join(", ") || "-" })}
            {t("admin.sslIssuer", { issuer: info.issuer })}
            {t("admin.sslCertExpiresAt", { date: expiry })}
            {info.selfSigned ? t("admin.sslSelfSigned") : null}
            {status?.renewal
              ? t("admin.sslRenewedBy", { plugin: status.renewal.pluginName })
              : null}
          </Facts>
        )}
      </div>
      {info && !info.selfSigned && !status?.renewal && (
        <p className="text-normal text-warn">
          {t("admin.sslNotRenewed", { date: expiry })}
        </p>
      )}
      <Textarea
        rows={5}
        value={cert}
        aria-label={t("admin.sslManualCert")}
        placeholder={t("admin.sslManualCertPlaceholder")}
        spellCheck={false}
        className="font-mono"
        onChange={(event) => setCert(event.target.value)}
      />
      <Textarea
        rows={5}
        value={key}
        aria-label={t("admin.sslManualKey")}
        placeholder={t("admin.sslManualKeyPlaceholder")}
        spellCheck={false}
        className="font-mono"
        onChange={(event) => setKey(event.target.value)}
      />
      <Muted>{t("admin.sslManualDesc")}</Muted>
      <Button className="w-fit" disabled={busy} onClick={() => void upload()}>
        {busy ? t("admin.sslManualUploadLoading") : t("admin.sslManualUpload")}
      </Button>
      <Muted>{t("admin.sslInfoNote")}</Muted>
    </SettingRow>
  );
}
