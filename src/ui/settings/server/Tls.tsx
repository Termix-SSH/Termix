import { formatDateTime, formatDate } from "@/lib/format";
import { runVisibleInterval } from "@/lib/visible-interval";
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
import { apiErrorMessage } from "@/lib/error-message";
import { certState } from "@/settings/server/cert-state";
import { DAY_MS, type CertState } from "@/settings/server/cert-state";

const POLL_MS = 2000;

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
      toast.error(apiErrorMessage(error, t("admin.sslManualUploadFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-1 text-normal">
        <span aria-hidden>{t("admin.sslManualCert")}</span>
        <Textarea
          rows={5}
          value={cert}
          aria-label={t("admin.sslManualCert")}
          placeholder={t("admin.sslManualCertPlaceholder")}
          spellCheck={false}
          className="font-mono"
          onChange={(event) => setCert(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1 text-normal">
        <span aria-hidden>{t("admin.sslManualKey")}</span>
        <Textarea
          rows={5}
          value={key}
          aria-label={t("admin.sslManualKey")}
          placeholder={t("admin.sslManualKeyPlaceholder")}
          spellCheck={false}
          className="font-mono"
          onChange={(event) => setKey(event.target.value)}
        />
      </div>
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

/** What the server has now, read again while a certificate is on its way. */
function useTlsStatus() {
  const [tls, setTls] = React.useState<TlsStatus | null>(null);
  const [auto, setAuto] = React.useState<CertificateStatus | null>(null);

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
    return runVisibleInterval(() => void refresh(), POLL_MS);
  }, [running, refresh]);

  return { tls, auto, refresh };
}

/** When the certificate runs out, and who gets the next one. */
function CertificateSummary({
  tls,
  auto,
}: {
  tls: TlsStatus | null;
  auto: CertificateStatus | null;
}) {
  const { t } = useTranslation();
  const info = tls?.certificate ?? null;
  const renewing = auto?.autoRenew ?? false;
  const state = certState(tls, renewing);
  // The hour matters when it only lives for days.
  const short =
    !!info &&
    Date.parse(info.notAfter) - Date.parse(info.notBefore) < 10 * DAY_MS;
  const date = (value: string) =>
    short ? formatDateTime(value) : formatDate(value);
  const due = !!auto?.renewsAt && Date.parse(auto.renewsAt) <= Date.now();
  // A plugin from the registry can renew it too.
  const renewer = renewing ? null : (tls?.renewal ?? null);
  const nextRenewal =
    auto?.renewsAt && !auto.needsNewCheck && !(due && auto.failure)
      ? due
        ? t("features.acme-ssl.renewsNow")
        : t("features.acme-ssl.renews", { date: date(auto.renewsAt) })
      : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-normal">
        <Badge variant={STATE_BADGE[state]}>{t(STATE_LABEL[state])}</Badge>
        {info && (
          <Facts className="flex-wrap text-fg-dim">
            {t("admin.sslNames", { names: info.names.join(", ") || "-" })}
            {t("admin.sslIssuer", { issuer: info.issuer })}
            {t("admin.sslCertExpiresAt", { date: date(info.notAfter) })}
            {info.selfSigned ? t("admin.sslSelfSigned") : null}
            {nextRenewal}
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
    </>
  );
}

/** The tab to show first: whatever got the certificate that is in use. */
function usedSource(tls: TlsStatus | null, auto: CertificateStatus): Source {
  const info = tls?.certificate;
  return auto.autoRenew || !info || info.selfSigned || tls?.renewal
    ? "auto"
    : "upload";
}

/** The HTTPS certificate the server uses, and two ways to get another. */
export function Tls() {
  const { t } = useTranslation();
  const { tls, auto, refresh } = useTlsStatus();
  const [picked, setPicked] = React.useState<Source | null>(null);
  const source: Source = auto ? (picked ?? usedSource(tls, auto)) : "upload";

  return (
    <SettingRow
      id="security.tls"
      label={t("admin.sectionSsl")}
      hint={t("admin.sslDescription")}
      help="https"
      wide
    >
      <CertificateSummary tls={tls} auto={auto} />
      {tls && !tls.enabled && (
        <Muted>
          {window.location.protocol === "https:"
            ? t("features.acme-ssl.proxyHasIt")
            : t("features.acme-ssl.port", { port: tls.port })}
        </Muted>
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
          renewing={auto?.autoRenew ?? false}
          onDone={async () => {
            await refresh();
            setPicked("upload");
          }}
        />
      )}
    </SettingRow>
  );
}
