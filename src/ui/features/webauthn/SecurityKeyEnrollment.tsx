import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { usePluginApi, useTranslation } from "@/app-api";
import { keyProblem, keyProblemText } from "@/auth/key-problems";
import {
  createWebAuthnApi,
  keyStepErrorText,
  onKeysChanged,
} from "./webauthn-api";

/** Settings > Security: ask for a key after the password, or stop asking. */
export function SecurityKeyEnrollment() {
  const { t } = useTranslation();
  const pluginApi = usePluginApi();
  const api = useMemo(() => createWebAuthnApi(pluginApi), [pluginApi]);
  const [status, setStatus] = useState<{ enabled: boolean; keys: number }>();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const load = () =>
      void api
        .factorStatus()
        .then(setStatus)
        .catch(() => {});
    load();
    return onKeysChanged(load);
  }, [api]);

  async function change(enabled: boolean) {
    setLoading(true);
    try {
      // With no key yet, adding one turns the step on.
      if (enabled && status?.keys === 0) {
        await api.register(t("securityKey.keyName"), "discouraged", true);
      } else {
        await api.setFactor(enabled);
      }
      setStatus(await api.factorStatus());
      toast.success(
        t(enabled ? "securityKey.turnedOn" : "securityKey.turnedOff"),
      );
    } catch (e) {
      const text = keyStepErrorText(e, t, t("securityKey.saveFailed"));
      if (text) toast.error(text);
    } finally {
      setLoading(false);
    }
  }

  if (!status) return null;
  const problem = keyProblem();
  return (
    <div className="flex flex-col gap-2">
      <span className="text-small text-fg-dim">
        {t("securityKey.description")}
      </span>
      <div className="flex items-center justify-between gap-2">
        <span className="text-small">
          {status.enabled ? t("securityKey.on") : t("securityKey.off")}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading || !!problem}
          onClick={() => void change(!status.enabled)}
        >
          {status.enabled
            ? t("securityKey.turnOff")
            : status.keys === 0
              ? t("securityKey.addKey")
              : t("securityKey.turnOn")}
        </Button>
      </div>
      {problem && (
        <p className="text-small text-fg-dim">
          {keyProblemText(problem, t)}
          {status.enabled && ` ${t("securityKey.otherAddress")}`}
        </p>
      )}
    </div>
  );
}
