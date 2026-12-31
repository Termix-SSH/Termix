import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { AdvancedBlock } from "@/components/section-card";
import { Select } from "@/components/select";
import {
  DATA_BITS,
  describeLine,
  FLOW_CONTROLS,
  PARITIES,
  STOP_BITS,
  type SerialLineSettings,
} from "@/types/serial/settings";

/** Everything about the line but its speed, folded away unless changed. */
export function SerialLineFields({
  line,
  desktop,
  onChange,
}: {
  line: SerialLineSettings;
  desktop: boolean;
  onChange: <K extends keyof SerialLineSettings>(
    key: K,
    value: SerialLineSettings[K],
  ) => void;
}) {
  const { t } = useTranslation();
  // The browser API has no 5 or 6 data bits and no software flow control.
  const dataBits = desktop ? DATA_BITS : DATA_BITS.filter((bits) => bits >= 7);
  const flowControls = desktop
    ? FLOW_CONTROLS
    : FLOW_CONTROLS.filter((kind) => kind !== "software");

  return (
    <AdvancedBlock defaultOpen={describeLine(line).split(" ")[1] !== "8N1"}>
      <FormRow label={t("dataBits")}>
        <Select
          value={line.dataBits}
          onValueChange={(value) => {
            const bits = DATA_BITS.find((n) => String(n) === value);
            if (bits) onChange("dataBits", bits);
          }}
          options={dataBits.map((bits) => ({
            value: String(bits),
            label: String(bits),
          }))}
        />
      </FormRow>
      <FormRow label={t("stopBits")}>
        <Select
          value={line.stopBits}
          onValueChange={(value) => {
            const bits = STOP_BITS.find((n) => String(n) === value);
            if (bits) onChange("stopBits", bits);
          }}
          options={STOP_BITS.map((bits) => ({
            value: String(bits),
            label: String(bits),
          }))}
        />
      </FormRow>
      <FormRow label={t("parity.label")}>
        <Select
          value={line.parity}
          onValueChange={(value) => {
            const parity = PARITIES.find((kind) => kind === value);
            if (parity) onChange("parity", parity);
          }}
          options={PARITIES.map((kind) => ({
            value: kind,
            label: t(`parity.${kind}`),
          }))}
        />
      </FormRow>
      <FormRow label={t("flowControl.label")}>
        <Select
          value={line.flowControl}
          onValueChange={(value) => {
            const flow = FLOW_CONTROLS.find((kind) => kind === value);
            if (flow) onChange("flowControl", flow);
          }}
          options={flowControls.map((kind) => ({
            value: kind,
            label: t(`flowControl.${kind}`),
          }))}
        />
      </FormRow>
    </AdvancedBlock>
  );
}
