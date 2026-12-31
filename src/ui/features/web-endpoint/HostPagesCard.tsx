import { useEffect, useState } from "react";
import { useHost, useTranslation } from "@/app-api";
import { GlobeIcon } from "@/components/icons";
import { List, ListRow, type ListTone } from "@/components/list";
import { formatDate } from "@/lib/format";
import {
  certificateStage,
  type CertificateStage,
} from "../../../types/certificate-expiry";
import { openSavedPage, pageCertificates, type KnownCertificate } from "./api";
import { pagesOf } from "./pages";

const TONES: Record<CertificateStage, ListTone> = {
  fine: "none",
  soon: "warning",
  last: "destructive",
  over: "destructive",
};
const TEXT: Partial<Record<ListTone, string>> = {
  warning: "text-warn",
  destructive: "text-error",
};

/** A host's https pages and when their certificates end. */
export function HostPagesCard({
  hostId,
  isVisible = true,
}: {
  hostId: number;
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const host = useHost(hostId);
  const [known, setKnown] = useState<{
    hostId: number;
    list: KnownCertificate[];
  } | null>(null);
  const id = host?.id;
  const syncId = host?.syncId;
  const origin = host?.connectionOrigin;

  useEffect(() => {
    if (!isVisible || id === undefined) return;
    let stale = false;
    pageCertificates({ id, syncId, connectionOrigin: origin })
      .then((list) => {
        if (!stale) setKnown({ hostId, list });
      })
      // The pages still open without their dates.
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [hostId, id, syncId, origin, isVisible]);

  if (!host) return null;
  const certificates = known?.hostId === hostId ? known.list : [];
  const now = Date.now();
  return (
    <List>
      {pagesOf(host)
        .filter((page) => page.scheme === "https")
        .map((page) => {
          const cert = certificates.find((c) => c.endpointId === page.id);
          const stage = cert
            ? certificateStage(cert.validFrom, cert.validTo, now)
            : "fine";
          const tone = TONES[stage];
          const key = stage === "over" ? "certificateEnded" : "certificateEnds";
          return (
            <ListRow
              key={page.id}
              icon={<GlobeIcon />}
              title={page.label}
              tone={tone}
              detail={
                <span className={TEXT[tone]}>
                  {cert
                    ? t(`webPages.${key}`, {
                        date: formatDate(cert.validTo),
                      })
                    : t("webPages.certificateUnknown")}
                </span>
              }
              onSelect={() => openSavedPage(host, page)}
            />
          );
        })}
    </List>
  );
}
