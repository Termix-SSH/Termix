import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FormRow } from "@/components/form-row";
import { HostOnly } from "@/components/host-default-badge";
import { AdvancedBlock } from "@/components/section-card";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { featureSettings, patchFeatureSettings } from "@/lib/feature-settings";
import { ConnectFactorSwitch } from "../../connect-factor";
import { Choice, SwitchField } from "../../fields";
import type { HostFormState } from "../../use-host-form";
import { SecretInput } from "./SecretInput";

/** The built-in feature that keeps the Warpgate switch in its host settings. */
const WARPGATE = "warpgate";

const KEY_TYPES = [
  "auto",
  "ssh-rsa",
  "ssh-ed25519",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "ssh-dss",
  "ssh-rsa-sha2-256",
  "ssh-rsa-sha2-512",
];
const KEY_TYPE_NAMES: Record<string, string> = {
  "ssh-rsa": "RSA",
  "ssh-ed25519": "Ed25519",
  "ecdsa-sha2-nistp256": "ECDSA P-256",
  "ecdsa-sha2-nistp384": "ECDSA P-384",
  "ecdsa-sha2-nistp521": "ECDSA P-521",
  "ssh-dss": "DSA",
  "ssh-rsa-sha2-256": "RSA SHA2-256",
  "ssh-rsa-sha2-512": "RSA SHA2-512",
};

/** The password that goes with a key or a credential. */
function ExtraPassword({ state, id }: { state: HostFormState; id: string }) {
  const { t } = useTranslation();
  return (
    <FormRow label={t("hostEditor.passwordOptional")} htmlFor={id}>
      <SecretInput
        id={id}
        value={state.form.password}
        saved="existing_password"
        savedLabel={t("hosts.passwordSaved")}
        onChange={(value) => state.setField("password", value)}
      />
    </FormRow>
  );
}

function MethodExtras({
  state,
  method,
}: {
  state: HostFormState;
  method: string;
}) {
  const { t } = useTranslation();
  const ids = useId();
  if (method === "credential") {
    return (
      <HostOnly>
        <ExtraPassword state={state} id={`${ids}-credpw`} />
      </HostOnly>
    );
  }
  if (method !== "key") return null;
  return (
    <>
      <ExtraPassword state={state} id={`${ids}-keypw`} />
      <FormRow label={t("hosts.keyTypeLabel")}>
        <Choice
          label={t("hosts.keyTypeLabel")}
          value={state.form.keyType}
          onChange={(value) => state.setField("keyType", value)}
          options={KEY_TYPES.map((type) => ({
            value: type,
            label:
              type === "auto" ? t("hosts.keyTypeAuto") : KEY_TYPE_NAMES[type],
          }))}
        />
      </FormRow>
    </>
  );
}

function WarpgateSwitch({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const shown = useInstalledPlugins().some(
    (plugin) => plugin.id === WARPGATE && plugin.enabled,
  );
  if (!shown) return null;
  return (
    <HostOnly>
      <SwitchField
        label={t("hostEditor.warpgate")}
        hint={t("hostEditor.warpgateHint")}
        checked={featureSettings(state.form, WARPGATE).useWarpgate === true}
        onChange={(on) =>
          state.updateForm(patchFeatureSettings(WARPGATE, { useWarpgate: on }))
        }
      />
    </HostOnly>
  );
}

/** The sign in settings most hosts never touch. */
export function MoreSignIn({
  state,
  method,
  children,
}: {
  state: HostFormState;
  method: string;
  /** Saving this login as a credential. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { form, setField } = state;
  const ids = useId();
  return (
    <AdvancedBlock title={t("hostEditor.moreSignIn")}>
      <MethodExtras state={state} method={method} />
      {children}
      <HostOnly>
        <SwitchField
          label={t("hosts.shareSshAuthLabel")}
          hint={t("hosts.shareSshAuthDesc")}
          checked={form.shareSshAuth}
          onChange={(on) => setField("shareSshAuth", on)}
        />
      </HostOnly>
      <SwitchField
        label={t("hosts.forceKeyboardInteractiveLabel")}
        hint={t("hosts.forceKeyboardInteractiveShortDesc")}
        settingKey="core.forceKeyboardInteractive"
        checked={form.forceKeyboardInteractive}
        onChange={(on) => setField("forceKeyboardInteractive", on)}
      />
      <WarpgateSwitch state={state} />
      <ConnectFactorSwitch state={state} />
      <HostOnly>
        <FormRow
          label={t("hosts.sudoPasswordLabel")}
          htmlFor={`${ids}-sudo`}
          hint={t("hosts.sudoPasswordDesc")}
        >
          <SecretInput
            id={`${ids}-sudo`}
            value={form.sudoPassword}
            saved="existing_sudo_password"
            savedLabel={t("hosts.sudoPasswordSaved")}
            onChange={(value) => setField("sudoPassword", value)}
          />
        </FormRow>
      </HostOnly>
    </AdvancedBlock>
  );
}
