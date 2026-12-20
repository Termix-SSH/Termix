/* eslint-disable react-refresh/only-export-components */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorLine } from "@/components/form-row";
import { CheckIcon } from "@/components/icons";
import {
  testHostConnection,
  type HostTestResult,
} from "@/api/ssh-host-management-api";
import { buildHostEditorPayload } from "./host-form-data";
import type { HostFormState } from "./use-host-form";

const TEST_REASONS: Record<string, string> = {
  auth: "hostEditor.test.auth",
  refused: "hostEditor.test.refused",
  timeout: "hostEditor.test.timeout",
  dns: "hostEditor.test.dns",
  unreachable: "hostEditor.test.unreachable",
  "host-key": "hostEditor.test.hostKey",
  "new-key": "hostEditor.test.newKey",
  "jump-host": "hostEditor.test.jumpHost",
  other: "hostEditor.test.other",
};

/** Logs in once with what the form holds. Null host id for a new host. */
export function useHostTest(state: HostFormState, hostId: number | null) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<HostTestResult | null>(null);
  const run = async () => {
    setTesting(true);
    setResult(null);
    try {
      const payload = buildHostEditorPayload(state.form, state.protocols);
      setResult(
        await testHostConnection(hostId, {
          ...payload,
          port: state.form.sshPort,
          ip: state.form.ip.trim(),
        }),
      );
    } catch {
      setResult({ ok: false, reason: "other" });
    } finally {
      setTesting(false);
    }
  };
  return { testing, result, run, clear: () => setResult(null) };
}

/** The answer of a test, in words. */
export function HostTestLine({
  result,
  className,
}: {
  result: HostTestResult | null;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!result) return null;
  const reason = "reason" in result ? result.reason : null;
  if (result.ok || reason === "new-key") {
    return (
      <p
        role="status"
        className={`flex items-center gap-1 text-normal text-fg ${className ?? ""}`}
      >
        {result.ok && <CheckIcon className="size-icon" />}
        {t(result.ok ? "hostEditor.test.ok" : TEST_REASONS["new-key"])}
      </p>
    );
  }
  return (
    <ErrorLine className={className}>
      {t(TEST_REASONS[reason ?? "other"] ?? TEST_REASONS.other)}
    </ErrorLine>
  );
}
