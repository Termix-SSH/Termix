import {
  type HostTestResult,
  testHostConnection,
} from "@/api/ssh-host-management-api";
import { useState } from "react";
import { buildHostEditorPayload } from "@/hosts/editor/host-form-data";
import type { HostFormState } from "@/hosts/editor/use-host-form";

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
