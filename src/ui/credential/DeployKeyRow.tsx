import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { deployCredentialKey } from "@/api/credentials-api";
import { Choice } from "@/hosts/editor/fields";
import type { Host } from "@/types/ui-types";

const REASONS: Record<string, string> = {
  auth: "hostEditor.test.auth",
  refused: "hostEditor.test.refused",
  timeout: "hostEditor.test.timeout",
  dns: "hostEditor.test.dns",
  unreachable: "hostEditor.test.unreachable",
  "host-key": "hostEditor.test.hostKey",
  "new-key": "credentials.deployNewKey",
  "jump-host": "hostEditor.test.jumpHost",
  "no-secret": "hostEditor.test.noSecret",
  command: "credentials.deployCommandFailed",
  "keys-write": "loginChange.reason.keys-write",
  "keys-off": "loginChange.reason.keys-off",
  other: "hostEditor.test.other",
};

/** Adds the credential's public key to a host's authorized_keys. */
export function DeployKeyRow({
  credentialId,
  hosts,
}: {
  credentialId: string;
  hosts: Host[];
}) {
  const { t } = useTranslation();
  const sshHosts = hosts.filter((host) => host.enableSsh !== false);
  const [hostId, setHostId] = useState(sshHosts[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    { ok: true; added: boolean } | { ok: false; reason: string } | null
  >(null);

  const deploy = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(
        await deployCredentialKey(Number(credentialId), Number(hostId)),
      );
    } catch {
      setResult({ ok: false, reason: "other" });
    } finally {
      setBusy(false);
    }
  };

  if (sshHosts.length === 0) {
    return (
      <p className="text-normal text-fg-dim">{t("credentials.noHosts")}</p>
    );
  }
  return (
    <FormRow
      label={t("credentials.deployHost")}
      hint={t("credentials.deployHint")}
    >
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Choice
            label={t("credentials.deployHost")}
            value={hostId}
            onChange={(value) => {
              setHostId(value);
              setResult(null);
            }}
            options={sshHosts.map((host) => ({
              value: host.id,
              label: host.name || host.ip,
            }))}
          />
        </div>
        <Button busy={busy} disabled={!hostId} onClick={() => void deploy()}>
          {t("credentials.deployButton")}
        </Button>
      </div>
      {result?.ok && (
        <span className="text-small text-fg">
          {t(
            result.added
              ? "credentials.deployAdded"
              : "credentials.deployPresent",
          )}
        </span>
      )}
      {result && "reason" in result && (
        <ErrorLine>{t(REASONS[result.reason] ?? REASONS.other)}</ErrorLine>
      )}
    </FormRow>
  );
}
