import { formatDate, shortDate } from "@/lib/format";
import { parseStamp } from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";
import { useTranslation } from "react-i18next";
import { certificateOf } from "@/credential/credential-attention";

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
