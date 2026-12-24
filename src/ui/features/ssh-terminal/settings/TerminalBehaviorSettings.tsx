import { formatNumber } from "@/lib/format";
import "@/i18n/parts/terminal-look";
import { DocsLink } from "@/components/docs-link";
import { ZapIcon } from "@/components/icons";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { Slider } from "@/components/slider";
import { useTranslation } from "@/app-api";
import { FAST_SCROLL_MODIFIERS } from "../look/terminal-themes";
import {
  type FastScrollModifier,
  type ShellIntegration,
  type HostTerminalSettings as HostTerminalValues,
} from "../../../../types/ssh-terminal/terminal-settings";

export function TerminalBehaviorSettings({
  form,
  setField,
}: {
  form: HostTerminalValues;
  setField: <K extends keyof HostTerminalValues>(
    key: K,
    value: HostTerminalValues[K],
  ) => void;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t("hosts.behaviorAndAdvanced")}
      actions={
        <>
          <DocsLink
            core="terminalGuideSessionsThatSurvive"
            label={t("hosts.enableAutoTmux")}
          />
          <DocsLink
            core="terminalGuideAppearance"
            label={t("hosts.localEchoLabel")}
          />
        </>
      }
      icon={<ZapIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-4 py-3">
        <SettingRow
          label={t("hosts.scrollbackBufferLabel")}
          defaultKey="scrollback"
          description={t("hosts.scrollbackMaxLines")}
        >
          <Slider
            valueText={formatNumber(form.scrollback)}
            aria-label={t("hosts.scrollbackBufferLabel")}
            min={1000}
            max={100000}
            step={1000}
            value={[form.scrollback]}
            onValueChange={([v]) => setField("scrollback", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.enableAutoTmux")}
          defaultKey="autoTmux"
          description={t("hosts.enableAutoTmuxDesc")}
        >
          <FakeSwitch
            checked={form.autoTmux}
            onChange={(v) => setField("autoTmux", v)}
          />
        </SettingRow>
        {form.autoTmux && (
          <SettingRow
            label={t("hosts.autoTmuxAskWhenOne")}
            defaultKey="autoTmuxAskWhenOne"
            description={t("hosts.autoTmuxAskWhenOneDesc")}
          >
            <FakeSwitch
              checked={form.autoTmuxAskWhenOne}
              onChange={(v) => setField("autoTmuxAskWhenOne", v)}
            />
          </SettingRow>
        )}
        <SettingRow
          label={t("hosts.shellIntegrationLabel")}
          defaultKey="shellIntegration"
          description={
            form.autoTmux && form.shellIntegration === "auto"
              ? t("hosts.shellIntegrationTmux")
              : t("hosts.shellIntegrationDesc")
          }
        >
          <Select
            value={form.shellIntegration}
            onChange={(e) =>
              setField("shellIntegration", e.target.value as ShellIntegration)
            }
            className="w-full"
          >
            <option value="off">{t("hosts.shellIntegrationOff")}</option>
            <option value="auto">{t("hosts.shellIntegrationAuto")}</option>
          </Select>
        </SettingRow>
        <SettingRow
          label={t("hosts.programNotificationsLabel")}
          defaultKey="programNotifications"
          description={t("hosts.programNotificationsDesc")}
        >
          <FakeSwitch
            checked={form.programNotifications}
            onChange={(v) => setField("programNotifications", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.useSSHTitleLabel")}
          defaultKey="useSSHTitle"
          description={t("hosts.useSSHTitleDesc")}
        >
          <FakeSwitch
            checked={form.useSSHTitle}
            onChange={(v) => setField("useSSHTitle", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("terminalLook.kittyKeyboard")}
          defaultKey="kittyKeyboard"
          description={t("terminalLook.kittyKeyboardDesc")}
        >
          <FakeSwitch
            checked={form.kittyKeyboard}
            onChange={(v) => setField("kittyKeyboard", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.enableAutoMosh")}
          defaultKey="autoMosh"
          description={t("hosts.enableAutoMoshDesc")}
        >
          <FakeSwitch
            checked={form.autoMosh}
            onChange={(v) => setField("autoMosh", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.autoReconnectLabel")}
          defaultKey="autoReconnect"
          description={t("hosts.autoReconnectDesc")}
        >
          <FakeSwitch
            checked={form.autoReconnect}
            onChange={(v) => setField("autoReconnect", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.keepOpenOnExitLabel")}
          defaultKey="keepOpenOnExit"
          description={t("hosts.keepOpenOnExitDesc")}
        >
          <FakeSwitch
            checked={form.keepOpenOnExit}
            onChange={(v) => setField("keepOpenOnExit", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.passwordPromptAutoFillLabel")}
          defaultKey="passwordPromptAutoFill"
          description={t("hosts.passwordPromptAutoFillDesc")}
        >
          <FakeSwitch
            checked={form.passwordPromptAutoFill}
            onChange={(v) => setField("passwordPromptAutoFill", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.sudoPasswordAutoFillLabel")}
          defaultKey="sudoPasswordAutoFill"
          description={t("hosts.sudoPasswordAutoFillDesc")}
        >
          <FakeSwitch
            checked={form.sudoPasswordAutoFill}
            onChange={(v) => setField("sudoPasswordAutoFill", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.suPasswordAutoFillLabel")}
          defaultKey="suPasswordAutoFill"
          description={t("hosts.suPasswordAutoFillDesc")}
        >
          <FakeSwitch
            checked={form.suPasswordAutoFill}
            onChange={(v) => setField("suPasswordAutoFill", v)}
          />
        </SettingRow>
        <SettingRow
          label={t("hosts.localEchoLabel")}
          defaultKey="localEcho"
          description={t("hosts.localEchoDesc")}
        >
          <Select
            value={form.localEcho}
            onChange={(e) =>
              setField("localEcho", e.target.value as "off" | "auto" | "on")
            }
            className="w-full"
          >
            <option value="off">{t("hosts.localEchoOff")}</option>
            <option value="auto">{t("hosts.localEchoAuto")}</option>
            <option value="on">{t("hosts.localEchoOn")}</option>
          </Select>
        </SettingRow>
        <SettingRow
          label={t("hosts.linkClickBehaviorLabel")}
          defaultKey="linkClickBehavior"
          description={t("hosts.linkClickBehaviorDesc")}
        >
          <Select
            value={form.linkClickBehavior}
            onChange={(e) =>
              setField(
                "linkClickBehavior",
                e.target.value as "confirm" | "direct" | "modifier",
              )
            }
            className="w-full"
          >
            <option value="confirm">
              {t("hosts.linkClickBehaviorConfirm")}
            </option>
            <option value="direct">{t("hosts.linkClickBehaviorDirect")}</option>
            <option value="modifier">
              {t("hosts.linkClickBehaviorModifier")}
            </option>
          </Select>
        </SettingRow>
        <div className="flex flex-col gap-3">
          <SettingRow
            label={t("hosts.fastScrollModifierLabel")}
            defaultKey="fastScrollModifier"
          >
            <Select
              value={form.fastScrollModifier}
              onChange={(e) =>
                setField(
                  "fastScrollModifier",
                  e.target.value as FastScrollModifier,
                )
              }
              className="w-full"
            >
              {FAST_SCROLL_MODIFIERS.map((m) => (
                <option key={m.value} value={m.value}>
                  {t(m.labelKey)}
                </option>
              ))}
            </Select>
          </SettingRow>
          <SettingRow
            label={t("hosts.fastScrollSensitivityLabel")}
            defaultKey="fastScrollSensitivity"
          >
            <Slider
              valueText={form.fastScrollSensitivity}
              aria-label={t("hosts.fastScrollSensitivityLabel")}
              min={1}
              max={10}
              step={1}
              value={[form.fastScrollSensitivity]}
              onValueChange={([v]) => setField("fastScrollSensitivity", v)}
            />
          </SettingRow>
        </div>
        {form.autoMosh && (
          <SettingRow
            label={t("hosts.moshCommandLabel")}
            defaultKey="moshCommand"
          >
            <Input
              placeholder="mosh"
              value={form.moshCommand}
              onChange={(e) => setField("moshCommand", e.target.value)}
            />
          </SettingRow>
        )}
      </div>
    </SectionCard>
  );
}
