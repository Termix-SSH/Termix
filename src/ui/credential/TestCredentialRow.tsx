import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { ErrorLine } from "@/components/form-row";
import { CheckIcon } from "@/components/icons";
import { testCredentialOnHost } from "@/api/credentials-api";
import { Choice } from "@/hosts/editor/fields";
import { TEST_REASONS } from "@/lib/host-test-reasons";
import type { Credential, Host } from "@/types/ui-types";

type Result = Awaited<ReturnType<typeof testCredentialOnHost>>;

/** The band that tries a saved credential on one of the user's own hosts. */
export function TestCredentialRow({
  credential,
  hosts,
  onClose,
}: {
  credential: Credential;
  hosts: Host[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const own = hosts.filter(
    (host) => host.enableSsh !== false && !host.isShared,
  );
  // A host already using this credential is the likely one.
  const [hostId, setHostId] = useState(
    () =>
      (
        own.find((host) => String(host.credentialId) === credential.id) ??
        own[0]
      )?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(
        await testCredentialOnHost(Number(credential.id), Number(hostId)),
      );
    } catch {
      setResult({ ok: false, reason: "other" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 truncate">
        {t("credentialChecks.testName", { name: credential.name })}
      </span>
      {own.length === 0 ? (
        <span className="text-fg-dim">{t("credentialChecks.testNoHosts")}</span>
      ) : (
        <>
          <div className="w-list">
            <Choice
              label={t("credentialChecks.testHost")}
              value={hostId}
              onChange={(value) => {
                setHostId(value);
                setResult(null);
              }}
              options={own.map((host) => ({
                value: host.id,
                label: host.name || host.ip,
              }))}
            />
          </div>
          <Button
            variant="primary"
            busy={busy}
            disabled={!hostId}
            onClick={() => void run()}
          >
            {t("credentialChecks.testButton")}
          </Button>
        </>
      )}
      <Button variant="ghost" onClick={onClose}>
        {t("credentialChecks.testClose")}
      </Button>
      {result?.ok && (
        <span role="status" className="flex items-center gap-1">
          <CheckIcon className="size-icon text-ok" />
          {t("credentialChecks.testOk")}
        </span>
      )}
      {result && "reason" in result && (
        <ErrorLine>
          {result.reason === "limited"
            ? t("credentialChecks.testLimited")
            : t(TEST_REASONS[result.reason] ?? TEST_REASONS.other)}
        </ErrorLine>
      )}
    </div>
  );
}
