import { useTabs, useTranslation } from "@/app-api";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { asksForFactor } from "@/auth/step-up";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { ShieldIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { formatDate } from "@/lib/format";
import type { PageCertificate } from "./api";
import type { FailedSession, Launch } from "./use-page-session";

/** The refusals this screen has its own words for. */
const REFUSED: Record<string, string> = {
  "server-targets-off": "refused.serverTargetsOff",
  "no-page": "tab.notFound",
  "not-synced": "refused.notSynced",
};

/** These get better with a retry, so they are shown as a failed connect. */
const HOST_KEY: Record<string, string> = {
  "host-key-new": "refused.hostKeyNew",
  "host-key-changed": "refused.hostKeyChanged",
};

/** A long fingerprint that can break over lines. */
const spaced = (fingerprint: string) =>
  fingerprint.replace(/((?:[0-9A-F]{2}:){3}[0-9A-F]{2}):/gi, "$1 ");

/** A certificate to trust, or a refusal in this screen's own words. */
function useUnavailable(failed: FailedSession | null, launch: Launch) {
  const { t } = useTranslation();
  const certificate: PageCertificate | undefined = failed?.certificate;
  if (certificate) {
    return {
      title: t(
        certificate.changed ? "certificate.changed" : "certificate.untrusted",
      ),
      hint: t("certificate.details", {
        subject: certificate.subject,
        issuer: certificate.issuer,
        date: formatDate(certificate.validTo),
        fingerprint: spaced(certificate.fingerprint),
      }),
      action: (
        <Button
          variant="primary"
          onClick={() => void launch({ trust: certificate.fingerprint })}
        >
          {t("certificate.trust")}
        </Button>
      ),
    };
  }
  const words = failed?.code ? REFUSED[failed.code] : undefined;
  return words ? { title: t(words) } : null;
}

/** Everything before the page is there: connecting, or why it did not. */
export function PageConnect({
  failed,
  hostId,
  title,
  address,
  launch,
  onCancelVerify,
  onEditHost,
  onClose,
}: {
  failed: FailedSession | null;
  hostId: number;
  title: string;
  address: string;
  launch: Launch;
  onCancelVerify: () => void;
  onEditHost?: () => void;
  onClose: (() => void) | false;
}) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const unavailable = useUnavailable(failed, launch);
  const requestTab = failed?.requestTab;
  const hostKey = failed?.code ? HOST_KEY[failed.code] : undefined;
  const verifying =
    failed &&
    asksForFactor({
      requestTab,
      requestKind: failed.verify ? "verify" : undefined,
    });
  return (
    <Pane className="relative h-full w-full">
      {verifying && (
        <ConnectVerifyPrompt
          onVerified={() => void launch()}
          onCancel={onCancelVerify}
        />
      )}
      <ConnectionScreen
        status={failed ? "error" : "connecting"}
        host={title}
        message={t("tab.connecting")}
        detail={address}
        errorDetail={hostKey ? t(hostKey) : failed?.message}
        unavailable={unavailable}
        onManualRetry={() => void launch()}
        onEditHost={requestTab ? undefined : onEditHost}
        onClose={onClose}
        extraActions={
          requestTab ? (
            <Button
              onClick={() =>
                tabs.openSingletonTab(requestTab, { data: { hostId } })
              }
            >
              <ShieldIcon />
              {t(failed?.verify ? "tab.verifyAccess" : "tab.requestAccess")}
            </Button>
          ) : undefined
        }
      />
    </Pane>
  );
}
