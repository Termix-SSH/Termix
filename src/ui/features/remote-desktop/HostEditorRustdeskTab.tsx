import { HOST_PROTOCOL_SECRET_KEPT, useTranslation } from "@/app-api";
import {
  AdvancedBlock,
  FakeSwitch,
  SectionCard,
  SettingRow,
} from "@/components/section-card";
import { Input } from "@/components/input";
import { Button, ButtonGroup } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { docsUrl } from "@/lib/docs";
import { DEFAULT_PORT } from "./host-remote";
import {
  DocsLinkAction,
  type GuacFieldSetter,
  type HostEditorForm,
  type HostEditorSetField,
} from "./host-editor-shared";

/** Session switches RustDesk has. The other display settings do not apply. */
const SESSION_SWITCHES = [
  ["disable-audio", "disableAudio"],
  ["disable-copy", "disableCopy"],
  ["disable-paste", "disablePaste"],
] as const;

export function HostEditorRustdeskTab({
  advanced = true,
  basic = true,
  form,
  setField,
  setGuacField,
  credentials = [],
}: {
  /** False in the simple host editor: connection and login only. */
  advanced?: boolean;
  /** False to leave out the connection and login cards shown elsewhere. */
  basic?: boolean;
  form: HostEditorForm;
  setField: HostEditorSetField;
  setGuacField: GuacFieldSetter;
  credentials?: { id: string; name: string; username: string }[];
}) {
  const { t } = useTranslation();
  const direct = form.rustdeskDirect;
  const savedPassword = form.rustdeskPassword === HOST_PROTOCOL_SECRET_KEPT;

  return (
    <>
      {basic && (
        <>
          <SectionCard
            title={t("hosts.guac.connection")}
            icon={null}
            action={
              <DocsLinkAction
                href={docsUrl("remoteDesktop")}
                label={t("hosts.docsLink")}
              />
            }
          >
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
          </SectionCard>
          <SectionCard title={t("hosts.guac.authentication")} icon={null}>
            {credentials.length > 0 && (
              <FormRow label={t("hosts.guac.authMethod")}>
                <ButtonGroup label={t("hosts.guac.authMethod")}>
                  <Button
                    aria-pressed={form.rustdeskAuthType === "direct"}
                    onClick={() => setField("rustdeskAuthType", "direct")}
                  >
                    {t("hosts.guac.authTypeDirect")}
                  </Button>
                  <Button
                    aria-pressed={form.rustdeskAuthType === "credential"}
                    onClick={() => setField("rustdeskAuthType", "credential")}
                  >
                    {t("hosts.guac.authTypeCredential")}
                  </Button>
                </ButtonGroup>
              </FormRow>
            )}
            {form.rustdeskAuthType === "credential" &&
            credentials.length > 0 ? (
              <FormRow label={t("hosts.guac.storedCredential")}>
                <Select
                  value={form.rustdeskCredentialId}
                  onChange={(e) =>
                    setField("rustdeskCredentialId", e.target.value)
                  }
                >
                  <option value="">{t("hosts.guac.selectCredential")}</option>
                  {credentials.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.username ? `${c.name} (${c.username})` : c.name}
                    </option>
                  ))}
                </Select>
              </FormRow>
            ) : (
              <FormRow
                label={t("hosts.guac.password")}
                hint={t("hosts.rustdesk.passwordDesc")}
              >
                <PasswordInput
                  placeholder={
                    savedPassword ? t("hosts.guac.passwordSaved") : "••••••••"
                  }
                  value={savedPassword ? "" : form.rustdeskPassword}
                  onFocus={() => {
                    if (savedPassword) setField("rustdeskPassword", "");
                  }}
                  onChange={(e) => setField("rustdeskPassword", e.target.value)}
                />
              </FormRow>
            )}
          </SectionCard>
        </>
      )}

      {advanced && (
        <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
          {SESSION_SWITCHES.map(([key, label]) => (
            <SettingRow
              key={key}
              label={t(`hosts.guac.${label}`)}
              description={t(`hosts.guac.${label}Desc`)}
            >
              <FakeSwitch
                checked={!!form.guacamoleConfig[key]}
                onChange={(on) => setGuacField(key, on)}
              />
            </SettingRow>
          ))}
        </SectionCard>
      )}
    </>
  );
}
