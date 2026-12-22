import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Textarea } from "@/components/textarea";
import { Facts, Segmented } from "@/components/panel-layout";
import {
  getCertificateStatus,
  type CertificateStatus,
} from "@/api/acme-ssl-api";
import {
  getTlsStatus,
  uploadTlsCertificate,
  type TlsStatus,
} from "@/api/tls-api";
import { Muted, SettingRow } from "../parts";
import { AutoCertificate } from "./AutoCertificate";

type CertState = "none" | "valid" | "expiring" | "expired";

const DAY_MS = 86_400_000;
const POLL_MS = 2000;

export function certState(
  status: TlsStatus | null,
  now = Date.now(),
): CertState {
  const cert = status?.certificate;
  if (!cert) return "none";
  const end = new Date(cert.notAfter).getTime();
  if (end <= now) return "expired";
  // Short ones are fine for most of their life, like the server sees it.
  const life = end - new Date(cert.notBefore).getTime();
  if (end - now < Math.min(30 * DAY_MS, life / 3)) return "expiring";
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

/** Paste a certificate and key made somewhere else. */
function UploadCertificate({
  renewing,
  onDone,
}: {
  renewing: boolean;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [cert, setCert] = React.useState("");
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);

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
      setCert("");
      setKey("");
      toast.success(t("admin.sslManualUploadSuccess"));
      if (answer.reloadMessage) toast.info(answer.reloadMessage);
      await onDone();
    } catch (error) {
      toast.error(errorText(error, t("admin.sslManualUploadFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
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
      <Muted>
        {t("admin.sslManualDesc")}
        {renewing && ` ${t("features.acme-ssl.uploadStops")}`}
      </Muted>
      <Button className="w-fit" disabled={busy} onClick={() => void upload()}>
        {busy ? t("admin.sslManualUploadLoading") : t("admin.sslManualUpload")}
      </Button>
    </>
  );
}

type Source = "auto" | "upload";

/** The HTTPS certificate the server uses, and two ways to get another. */
export function Tls() {
  const { t } = useTranslation();
  const [tls, setTls] = React.useState<TlsStatus | null>(null);
  const [auto, setAuto] = React.useState<CertificateStatus | null>(null);
  const [picked, setPicked] = React.useState<Source | null>(null);

  const refresh = React.useCallback(async () => {
    try {
      const status = await getCertificateStatus();
      setAuto(status);
      setTls(status.tls);
    } catch {
      await getTlsStatus()
        .then(setTls)
        .catch(() => {});
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const running = auto?.running ?? false;
  React.useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, refresh]);

  const info = tls?.certificate ?? null;
  const state = certState(tls);
  const date = (value: string) => new Date(value).toLocaleDateString();
  const renewing = auto?.autoRenew ?? false;
  // A plugin from the registry can renew it too.
  const renewer = renewing ? null : (tls?.renewal ?? null);
  const source: Source = !auto
    ? "upload"
    : (picked ??
      (renewing || !info || info.selfSigned || renewer ? "auto" : "upload"));

  return (
    <SettingRow
      id="security.tls"
      label={t("admin.sectionSsl")}
      hint={t("admin.sslDescription")}
      help="https"
      wide
    >
      <div className="flex flex-wrap items-center gap-2 text-normal">
        <Badge variant={STATE_BADGE[state]}>{t(STATE_LABEL[state])}</Badge>
        {info && (
          <Facts className="flex-wrap text-fg-dim">
            {t("admin.sslNames", { names: info.names.join(", ") || "-" })}
            {t("admin.sslIssuer", { issuer: info.issuer })}
            {t("admin.sslCertExpiresAt", { date: date(info.notAfter) })}
            {info.selfSigned ? t("admin.sslSelfSigned") : null}
            {auto?.renewsAt &&
            !info.selfSigned &&
            !auto.needsNewCheck &&
            new Date(auto.renewsAt).getTime() > Date.now()
              ? t("features.acme-ssl.renews", { date: date(auto.renewsAt) })
              : null}
            {renewer
              ? t("admin.sslRenewedBy", { plugin: renewer.pluginName })
              : null}
          </Facts>
        )}
      </div>
      {info && !info.selfSigned && !renewing && !renewer && (
        <p className="text-normal text-warn">
          {t("admin.sslNotRenewed", { date: date(info.notAfter) })}
        </p>
      )}
      {auto && (
        <Segmented<Source>
          value={source}
          onChange={setPicked}
          label={t("admin.sectionSsl")}
          options={[
            { value: "auto", label: t("features.acme-ssl.autoRenew") },
            { value: "upload", label: t("features.acme-ssl.upload") },
          ]}
        />
      )}
      {source === "auto" && auto ? (
        <AutoCertificate status={auto} onChange={refresh} />
      ) : (
        <UploadCertificate
          renewing={renewing}
          onDone={async () => {
            await refresh();
            setPicked("upload");
          }}
        />
      )}
    </SettingRow>
  );
}
