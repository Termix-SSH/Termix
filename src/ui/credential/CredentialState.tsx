/* eslint-disable react-refresh/only-export-components */
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/status";
import { shortDate, formatDate } from "@/lib/format";
import { parseStamp } from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";
import { certificateOf, type Attention } from "./credential-attention";

export function AttentionBadges({ items }: { items: Attention[] }) {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {items.map((item) => (
        <span key={item.id} title={t(item.hintKey, { count: item.count ?? 0 })}>
          <StatusBadge tone={item.tone}>{t(item.labelKey)}</StatusBadge>
        </span>
      ))}
    </span>
  );
}

/** When the secret last changed, or when the certificate ends. */
export function useSecretAge(): (credential: Credential) => string {
  const { t } = useTranslation();
  return (credential) => {
    const certificate = certificateOf(credential);
    if (certificate) {
      if (!certificate.endsAt) return t("credentialChecks.certificateNoEnd");
      return t(
        certificate.endsAt <= new Date()
          ? "credentialChecks.certificateEnded"
          : "credentialChecks.certificateEnds",
        { date: formatDate(certificate.endsAt) },
      );
    }
    const changed = parseStamp(credential.secretChangedAt);
    return changed
      ? shortDate(changed.toISOString())!
      : t("credentialChecks.unknown");
  };
}
