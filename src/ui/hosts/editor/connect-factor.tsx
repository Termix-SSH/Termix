import { featureSettings, patchFeatureSettings } from "@/lib/feature-settings";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HostOnly } from "@/components/host-default-badge";
import { getLoginRules } from "@/api/login-security-api";
import type { HostFormState } from "./use-host-form";
import { SwitchField } from "./fields";

const FEATURE = "login-security";

/**
 * Marks a host as one that asks for the second factor first. Only there while
 * the server asks on marked hosts.
 */
export function ConnectFactorSwitch({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const [marked, setMarked] = useState(false);
  useEffect(() => {
    let live = true;
    getLoginRules()
      .then((rules) => {
        if (live) setMarked(rules?.connectFactor === "marked");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!marked) return null;
  const label = "features.login-security.settings.host.requireConnectFactor";
  return (
    <HostOnly>
      <SwitchField
        label={t(`${label}.label`)}
        hint={t(`${label}.description`)}
        checked={
          featureSettings(state.form, FEATURE).requireConnectFactor === true
        }
        onChange={(on) =>
          state.updateForm(
            patchFeatureSettings(FEATURE, { requireConnectFactor: on }),
          )
        }
      />
    </HostOnly>
  );
}
