import type { KeyboardEvent, ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { QuickConnectFields } from "../QuickConnectFields";
import type { QuickConnectState } from "./use-quick-connect-form";

/** Where to connect: the protocol, address, port and its own fields. */
export function QuickConnectAddress({
  form,
  protocolRow,
  autoFocus,
  onEnter,
}: {
  form: QuickConnectState;
  protocolRow: ReactNode;
  autoFocus: boolean;
  onEnter: (event: KeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const { protocol } = form;
  const { options } = protocol;
  const extra = options?.fields ?? [];
  const advanced = extra.filter((field) => field.advanced);
  const fieldRows = (rows: typeof extra) => (
    <QuickConnectFields
      fields={rows}
      values={protocol.fields}
      onChange={protocol.setField}
      onEnter={onEnter}
    />
  );

  return (
    <SectionCard title={t("hosts.connection")} icon={null}>
      {protocolRow}
      <FormRow
        label={t(options?.addressLabelKey ?? "hostEditor.address")}
        hint={options?.addressHintKey && t(options.addressHintKey)}
      >
        <Input
          placeholder={
            options?.addressLabelKey
              ? undefined
              : t("newUi.sidebar.quickConnect.hostPlaceholder")
          }
          value={form.host}
          onChange={(e) => form.setHost(e.target.value)}
          onKeyDown={onEnter}
          autoFocus={autoFocus}
        />
      </FormRow>
      {!options?.noPort && (
        <FormRow label={t("newUi.sidebar.quickConnect.portLabel")}>
          <Input
            placeholder={protocol.defaultPort}
            value={protocol.port}
            inputMode="numeric"
            onChange={(e) => protocol.setPort(e.target.value)}
            onKeyDown={onEnter}
            className="w-short-field"
          />
        </FormRow>
      )}
      {fieldRows(extra.filter((field) => !field.advanced))}
      {advanced.length > 0 && (
        <AdvancedBlock>{fieldRows(advanced)}</AdvancedBlock>
      )}
    </SectionCard>
  );
}
