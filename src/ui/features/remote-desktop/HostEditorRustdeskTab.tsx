import { useTranslation } from "@/app-api";
import {
  AdvancedBlock,
  FakeSwitch,
  SectionCard,
  SettingRow,
} from "@/components/section-card";
import { Input } from "@/components/input";
import { FormRow } from "@/components/form-row";
import { DEFAULT_PORT } from "./host-remote";
import {
  ConnectionCard,
  RemoteLoginCard,
  RemotePasswordField,
  type HostEditorTabProps,
} from "./host-editor-shared";
import { useGuacFields } from "@/features/remote-desktop/use-guac-fields";

export function HostEditorRustdeskTab({
  advanced = true,
  basic = true,
  form,
  setField,
  setGuacField,
  credentials,
}: HostEditorTabProps) {
  const { t } = useTranslation();
  const guac = useGuacFields(form, setGuacField);
  const direct = form.rustdeskDirect;

  return (
    <>
      {basic && (
        <>
          <ConnectionCard>
            {direct ? (
              <FormRow label={t("hosts.rustdesk.port")}>
                <Input
                  type="number"
                  className="w-short-field"
                  placeholder={String(DEFAULT_PORT.rustdesk)}
                  value={form.rustdeskPort}
                  onChange={(e) =>
                    setField("rustdeskPort", Number(e.target.value))
                  }
                />
              </FormRow>
            ) : (
              <FormRow
                label={t("hosts.rustdesk.id")}
                hint={t("hosts.rustdesk.idDesc")}
              >
                <Input
                  placeholder="123 456 789"
                  value={form.rustdeskId}
                  onChange={(e) => setField("rustdeskId", e.target.value)}
                />
              </FormRow>
            )}
            <AdvancedBlock defaultOpen={direct || !!form.rustdeskIdServer}>
              {!direct && (
                <>
                  <FormRow
                    label={t("hosts.rustdesk.idServer")}
                    hint={t("hosts.rustdesk.serverDesc")}
                  >
                    <Input
                      placeholder={t("hosts.rustdesk.idServerPlaceholder")}
                      value={form.rustdeskIdServer}
                      onChange={(e) =>
                        setField("rustdeskIdServer", e.target.value)
                      }
                    />
                  </FormRow>
                  {!!form.rustdeskIdServer.trim() && (
                    <>
                      <FormRow label={t("hosts.rustdesk.relayServer")}>
                        <Input
                          placeholder={t(
                            "hosts.rustdesk.relayServerPlaceholder",
                          )}
                          value={form.rustdeskRelayServer}
                          onChange={(e) =>
                            setField("rustdeskRelayServer", e.target.value)
                          }
                        />
                      </FormRow>
                      <FormRow
                        label={t("hosts.rustdesk.key")}
                        hint={t("hosts.rustdesk.keyDesc")}
                      >
                        <Input
                          value={form.rustdeskKey}
                          onChange={(e) =>
                            setField("rustdeskKey", e.target.value)
                          }
                        />
                      </FormRow>
                    </>
                  )}
                </>
              )}
              <SettingRow
                label={t("hosts.rustdesk.direct")}
                description={t("hosts.rustdesk.directDesc")}
              >
                <FakeSwitch
                  checked={direct}
                  onChange={(on) => setField("rustdeskDirect", on)}
                />
              </SettingRow>
              {direct && (
                <SettingRow
                  label={t("hosts.rustdesk.allowPlain")}
                  description={t("hosts.rustdesk.unencryptedNote")}
                >
                  <FakeSwitch
                    checked={form.rustdeskAllowPlain}
                    onChange={(on) => setField("rustdeskAllowPlain", on)}
                  />
                </SettingRow>
              )}
            </AdvancedBlock>
          </ConnectionCard>
          <RemoteLoginCard
            protocol="rustdesk"
            form={form}
            setField={setField}
            credentials={credentials}
          >
            <RemotePasswordField
              protocol="rustdesk"
              label={t("hosts.guac.password")}
              hint={t("hosts.rustdesk.passwordDesc")}
              form={form}
              setField={setField}
            />
          </RemoteLoginCard>
        </>
      )}

      {advanced && (
        <SectionCard title={t("hosts.guac.session")} icon={null}>
          {guac.text("client-name", "clientName", {
            placeholder: "Termix",
            hint: "clientNameHint",
          })}
        </SectionCard>
      )}
      {advanced && (
        <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
          {guac.toggle("disable-audio", "disableAudio")}
          {guac.toggle("disable-copy", "disableCopy")}
          {guac.toggle("disable-paste", "disablePaste")}
        </SectionCard>
      )}
    </>
  );
}
