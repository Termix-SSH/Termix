import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, ButtonGroup } from "@/components/button";
import {
  challengeSecondFactor,
  type SecondFactorRef,
} from "@/api/auth-methods-api";
import { useSecondFactors } from "@/registry/auth-registry";
import { pluginKey } from "@/lib/plugin-i18n";
import { PluginSecondFactorView, type ShowError } from "./PluginLoginParts";
import {
  canDrawSecondFactor,
  canUseSecondFactor,
  factorsToShow,
} from "@/auth/second-factor-kinds";

/** The step after the password: a code, a security key, or a plugin's own. */
export function SecondFactorStep({
  asked,
  known,
  pendingToken,
  rememberMe,
  busy,
  pluginsLoading,
  verify,
  onRetryPlugins,
  onCancel,
  onError,
}: {
  asked: SecondFactorRef[];
  known: SecondFactorRef[];
  /** Empty when the server keeps the half done login in a cookie. */
  pendingToken: string;
  rememberMe: boolean;
  busy: boolean;
  pluginsLoading: boolean;
  verify: (factorId: string, body: Record<string, unknown>) => Promise<void>;
  onRetryPlugins: () => void;
  onCancel: () => void;
  onError: ShowError;
}) {
  const { t } = useTranslation();
  const uis = useSecondFactors();
  const factors = factorsToShow(asked, known, uis);
  const [picked, setPicked] = useState("");
  const first = factors.find(canUseSecondFactor) ?? factors[0];
  const current = picked || first?.id || "";
  const factor = factors.find((entry) => entry.id === current);
  const ui = uis.find((entry) => entry.id === current);
  const label = (entry: SecondFactorRef) => {
    if (!entry.labelKey) {
      const own = uis.find((candidate) => candidate.id === entry.id);
      return own ? t(own.titleKey) : entry.id;
    }
    return t(pluginKey(entry.pluginId, entry.labelKey), {
      defaultValue: entry.id,
    });
  };
  const challenge = () =>
    challengeSecondFactor(current, pendingToken || undefined);
  const check = (body: Record<string, unknown>) => verify(current, body);

  let body;
  if (!ui?.component && factor && canDrawSecondFactor(factor)) {
    body = (
      <PluginSecondFactorView
        key={current}
        factor={factor}
        disabled={busy}
        verify={check}
        challenge={challenge}
        cancel={onCancel}
        onError={onError}
      />
    );
  } else if (ui?.component) {
    const Component = ui.component;
    body = (
      <Component
        key={current}
        factorId={current}
        rememberMe={rememberMe}
        disabled={busy}
        verify={check}
        challenge={challenge}
        cancel={onCancel}
      />
    );
  } else {
    body = (
      <div className="flex flex-col gap-3" aria-live="polite">
        <p className="text-normal text-fg-dim">
          {t(pluginsLoading ? "common.loading" : "auth.secondFactorNoUI")}
        </p>
        <Button
          className="w-full"
          disabled={pluginsLoading}
          onClick={onRetryPlugins}
        >
          {t("auth.retrySecondFactorUI")}
        </Button>
        <Button variant="ghost" className="w-full" onClick={onCancel}>
          {t("common.back")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {factors.length > 1 && (
        <ButtonGroup
          label={t("auth.secondFactorChoice")}
          value={current}
          onChange={setPicked}
          items={factors.map((entry) => ({
            value: entry.id,
            label: label(entry),
          }))}
        />
      )}
      {body}
    </div>
  );
}
