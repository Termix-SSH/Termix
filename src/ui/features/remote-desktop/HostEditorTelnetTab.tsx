import { useTranslation } from "@/app-api";
import { SectionCard } from "@/components/section-card";
import { Input } from "@/components/input";
import { FormRow } from "@/components/form-row";
import { GuacdProxyCard } from "./GuacdProxyCard";
import {
  ConnectionCard,
  RemoteLoginCard,
  RemotePasswordField,
  useGuacFields,
  type HostEditorTabProps,
} from "./host-editor-shared";

export function HostEditorTelnetTab({
  advanced = true,
  basic = true,
  form,
  setField,
  setGuacField,
  hostId,
  credentials,
}: HostEditorTabProps) {
  const { t } = useTranslation();
  const guac = useGuacFields(form, setGuacField);
  const fields = { form, setField };

  return (
    <>
      {basic && (
        <>
          <ConnectionCard>
            <FormRow label={t("hosts.guac.telnetPort")}>
              <Input
                type="number"
                placeholder="23"
                value={form.telnetPort}
                onChange={(e) => setField("telnetPort", Number(e.target.value))}
              />
            </FormRow>
          </ConnectionCard>
          <GuacdProxyCard hostId={hostId} setGuacField={setGuacField} />
          <RemoteLoginCard
            protocol="telnet"
            credentials={credentials}
            {...fields}
          >
            <FormRow label={t("hosts.guac.username")}>
              <Input
                placeholder="admin"
                value={form.telnetUser}
                onChange={(e) => setField("telnetUser", e.target.value)}
              />
            </FormRow>
            <RemotePasswordField
              protocol="telnet"
              label={t("hosts.guac.password")}
              {...fields}
            />
          </RemoteLoginCard>
        </>
      )}

      {advanced && (
        <>
          <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
            {guac.size()}
          </SectionCard>

          <SectionCard title={t("hosts.guac.terminalSettings")} icon={null}>
            {guac.select("terminal-type", "terminalType", [
              { value: "xterm" },
              { value: "xterm-256color" },
              { value: "vt100", text: "VT100" },
              { value: "vt220", text: "VT220" },
            ])}
            {guac.text("font-name", "fontName", {
              placeholder: "monospace",
              hint: "fontNameDesc",
            })}
            <FormRow label={t("hosts.guac.fontSize")}>
              <Input
                type="number"
                value={form.guacamoleConfig["font-size"] ?? 12}
                onChange={(e) =>
                  setGuacField("font-size", Number(e.target.value))
                }
              />
            </FormRow>
            {guac.select("color-scheme", "colorScheme", [
              { value: "black-white", name: "blackOnWhite" },
              { value: "white-black", name: "whiteOnBlack" },
              { value: "gray-black", name: "grayOnBlack" },
              { value: "green-black", name: "greenOnBlack" },
            ])}
            {guac.select("backspace", "backspaceKey", [
              { value: "127", text: "DEL (127)" },
              { value: "8", text: "BS (8)" },
            ])}
          </SectionCard>

          {guac.recordingCard({ mouse: false })}
        </>
      )}
    </>
  );
}
