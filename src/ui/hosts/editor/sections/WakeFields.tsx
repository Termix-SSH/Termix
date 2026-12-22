import { useId } from "react";
import { useTranslation } from "react-i18next";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import type { Host } from "@/types/ui-types";
import { PLUGIN_ID } from "../../../../types/wake-on-lan/host-settings";
import { wakeErrors } from "../host-validation";
import type { HostFormState } from "../use-host-form";
import { Choice, SwitchField } from "../fields";

const KEY = "features.wake-on-lan.settings.host";

/** What waking the host over the network needs. */
export function WakeFields({
  state,
  host,
  hosts,
}: {
  state: HostFormState;
  host: Host | null;
  hosts: Host[];
}) {
  const { t } = useTranslation();
  const ids = useId();
  const all = (state.form.pluginSettings ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const values = all[PLUGIN_ID] ?? {};
  const text = (key: string) =>
    typeof values[key] === "string" ? (values[key] as string) : "";
  const set = (key: string, value: unknown) =>
    state.updateForm((form) => {
      const current = (form.pluginSettings ?? {}) as typeof all;
      return {
        pluginSettings: {
          ...current,
          [PLUGIN_ID]: { ...(current[PLUGIN_ID] ?? {}), [key]: value },
        },
      };
    });
  const errors = wakeErrors(values);
  const through = text("wakeThrough");
  const relays = hosts.filter(
    (item) => item.enableSsh && item.syncId && item.id !== host?.id,
  );
  const known = !through || relays.some((item) => item.syncId === through);

  return (
    <>
      <FormRow
        label={t(`${KEY}.macAddress.label`)}
        htmlFor={`${ids}-mac`}
        hint={t(`${KEY}.macAddress.description`)}
        error={errors.macAddress ? t(errors.macAddress) : undefined}
      >
        <Input
          id={`${ids}-mac`}
          placeholder="aa:bb:cc:dd:ee:ff"
          aria-invalid={!!errors.macAddress}
          value={text("macAddress")}
          onChange={(event) => set("macAddress", event.target.value)}
        />
      </FormRow>
      {text("macAddress").trim() !== "" && (
        <>
          <FormRow
            label={t(`${KEY}.broadcastAddress.label`)}
            htmlFor={`${ids}-broadcast`}
            error={
              errors.broadcastAddress ? t(errors.broadcastAddress) : undefined
            }
          >
            <Input
              id={`${ids}-broadcast`}
              placeholder="255.255.255.255"
              aria-invalid={!!errors.broadcastAddress}
              value={text("broadcastAddress")}
              onChange={(event) => set("broadcastAddress", event.target.value)}
            />
          </FormRow>
          <FormRow
            label={t(`${KEY}.wakeThrough.label`)}
            hint={t(`${KEY}.wakeThrough.description`)}
          >
            <Choice
              label={t(`${KEY}.wakeThrough.label`)}
              value={through}
              onChange={(value) => set("wakeThrough", value)}
              options={[
                { value: "", label: t("features.wake-on-lan.form.server") },
                ...relays.map((item) => ({
                  value: item.syncId!,
                  label: item.name || item.ip,
                })),
                ...(known
                  ? []
                  : [
                      {
                        value: through,
                        label: t("features.wake-on-lan.form.goneHost"),
                      },
                    ]),
              ]}
            />
          </FormRow>
          <SwitchField
            label={t(`${KEY}.wakeOnConnect.label`)}
            hint={t(`${KEY}.wakeOnConnect.description`)}
            checked={values.wakeOnConnect === true}
            onChange={(on) => set("wakeOnConnect", on)}
          />
        </>
      )}
    </>
  );
}
