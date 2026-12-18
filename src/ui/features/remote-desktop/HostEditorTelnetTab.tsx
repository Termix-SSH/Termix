import { HOST_PROTOCOL_SECRET_KEPT, useTranslation } from "@/app-api";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { Select2 } from "@/components/select2";
import { docsUrl } from "@/lib/docs";
import { GuacdProxyCard } from "./GuacdProxyCard";
import {
  DocsLinkAction,
  type HostEditorForm,
  type HostEditorSetField,
  type GuacFieldSetter,
} from "./host-editor-shared";

export function HostEditorTelnetTab({
  advanced = true,
  form,
  setField,
  setGuacField,
  hostId,
  credentials,
}: {
  /** False in the simple host editor: connection and login only. */
  advanced?: boolean;
  form: HostEditorForm;
  setField: HostEditorSetField;
  setGuacField: GuacFieldSetter;
  hostId?: string;
  credentials?: { id: string; name: string; username: string }[];
}) {
  const { t } = useTranslation();

  return (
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
        <div className="flex flex-col gap-3">
          <FormRow label={t("hosts.guac.telnetPort")}>
            <Input
              type="number"
              placeholder="23"
              value={form.telnetPort}
              onChange={(e) => setField("telnetPort", Number(e.target.value))}
            />
          </FormRow>
        </div>
      </SectionCard>
      <GuacdProxyCard hostId={hostId} setGuacField={setGuacField} />
      <SectionCard title={t("hosts.guac.authentication")} icon={null}>
        <div className="flex flex-col gap-3">
          {credentials && credentials.length > 0 && (
            <FormRow label={t("hosts.guac.authMethod")}>
              <div className="flex flex-wrap gap-2">
                {(["direct", "credential"] as const).map((m) => (
                  <Button
                    key={m}
                    type="button"
                    aria-pressed={form.telnetAuthType === m}
                    onClick={() => setField("telnetAuthType", m)}
                  >
                    {t(
                      `hosts.guac.authType${m.charAt(0).toUpperCase() + m.slice(1)}`,
                    )}
                  </Button>
                ))}
              </div>
            </FormRow>
          )}
          {form.telnetAuthType === "credential" &&
          credentials &&
          credentials.length > 0 ? (
            <FormRow label={t("hosts.guac.storedCredential")}>
              <Select2
                value={form.telnetCredentialId}
                onChange={(e) => setField("telnetCredentialId", e.target.value)}
              >
                <option value="">{t("hosts.guac.selectCredential")}</option>
                {credentials.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.username ? `${c.name} (${c.username})` : c.name}
                  </option>
                ))}
              </Select2>
            </FormRow>
          ) : (
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.username")}>
                <Input
                  placeholder="admin"
                  value={form.telnetUser}
                  onChange={(e) => setField("telnetUser", e.target.value)}
                />
              </FormRow>
              <FormRow label={t("hosts.guac.password")}>
                <PasswordInput
                  placeholder={
                    form.telnetPassword === HOST_PROTOCOL_SECRET_KEPT
                      ? t("hosts.guac.passwordSaved")
                      : "••••••••"
                  }
                  value={
                    form.telnetPassword === HOST_PROTOCOL_SECRET_KEPT
                      ? ""
                      : form.telnetPassword
                  }
                  onFocus={() => {
                    if (form.telnetPassword === HOST_PROTOCOL_SECRET_KEPT)
                      setField("telnetPassword", "");
                  }}
                  onChange={(e) => setField("telnetPassword", e.target.value)}
                />
              </FormRow>
            </div>
          )}
        </div>
      </SectionCard>

      {advanced && (
        <>
          <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-3">
                <FormRow label={t("hosts.guac.width")}>
                  <Input
                    type="number"
                    placeholder="Auto"
                    value={form.guacamoleConfig["width"] ?? ""}
                    onChange={(e) => setGuacField("width", e.target.value)}
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.height")}>
                  <Input
                    type="number"
                    placeholder="Auto"
                    value={form.guacamoleConfig["height"] ?? ""}
                    onChange={(e) => setGuacField("height", e.target.value)}
                  />
                </FormRow>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.terminalSettings")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.terminalType")}>
                <Select2
                  value={form.guacamoleConfig["terminal-type"] ?? "auto"}
                  onChange={(e) =>
                    setGuacField("terminal-type", e.target.value)
                  }
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="xterm">xterm</option>
                  <option value="xterm-256color">xterm-256color</option>
                  <option value="vt100">VT100</option>
                  <option value="vt220">VT220</option>
                </Select2>
              </FormRow>
              <FormRow label={t("hosts.guac.fontName")}>
                <Input
                  placeholder="monospace"
                  value={form.guacamoleConfig["font-name"] ?? ""}
                  onChange={(e) => setGuacField("font-name", e.target.value)}
                />
                <p className="text-small text-fg-dim">
                  {t("hosts.guac.fontNameDesc")}
                </p>
              </FormRow>
              <FormRow label={t("hosts.guac.fontSize")}>
                <Input
                  type="number"
                  value={form.guacamoleConfig["font-size"] ?? 12}
                  onChange={(e) =>
                    setGuacField("font-size", Number(e.target.value))
                  }
                />
              </FormRow>
              <FormRow label={t("hosts.guac.colorScheme")}>
                <Select2
                  value={form.guacamoleConfig["color-scheme"] ?? "auto"}
                  onChange={(e) => setGuacField("color-scheme", e.target.value)}
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="black-white">
                    {t("hosts.guac.options.blackOnWhite")}
                  </option>
                  <option value="white-black">
                    {t("hosts.guac.options.whiteOnBlack")}
                  </option>
                  <option value="gray-black">
                    {t("hosts.guac.options.grayOnBlack")}
                  </option>
                  <option value="green-black">
                    {t("hosts.guac.options.greenOnBlack")}
                  </option>
                </Select2>
              </FormRow>
              <FormRow label={t("hosts.guac.backspaceKey")}>
                <Select2
                  value={form.guacamoleConfig["backspace"] ?? "auto"}
                  onChange={(e) => setGuacField("backspace", e.target.value)}
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="127">DEL (127)</option>
                  <option value="8">BS (8)</option>
                </Select2>
              </FormRow>
            </div>
          </SectionCard>

          <SectionCard
            title={t("hosts.guac.sessionRecording")}
            icon={null}
            action={
              <DocsLinkAction
                href={docsUrl("remoteDesktopRecording")}
                label={t("hosts.docsLink")}
              />
            }
          >
            <div className="flex flex-col gap-3">
              <SettingRow
                label={t("hosts.guac.excludeOutput")}
                description={t("hosts.guac.excludeOutputDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["recording-exclude-output"]}
                  onChange={(v) => setGuacField("recording-exclude-output", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.includeKeystrokes")}
                description={t("hosts.guac.includeKeystrokesDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["recording-include-keys"]}
                  onChange={(v) => setGuacField("recording-include-keys", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>
        </>
      )}
    </>
  );
}
