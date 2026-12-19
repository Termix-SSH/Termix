import { ZapIcon } from "@/components/icons";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { HostDefaultBadge } from "@/lib/host-defaults-context";
import { Input } from "@/components/input";
import { Select2 } from "@/components/select2";
import { Slider } from "@/components/slider";
import { useTranslation } from "@/app-api";
import { FAST_SCROLL_MODIFIERS } from "../look/terminal-themes";
import {
  type FastScrollModifier,
  type HostTerminalSettings as HostTerminalValues,
} from "../../../../types/ssh-terminal/terminal-settings";
import { docsUrl } from "@/lib/docs";

import { kit } from "@/components/kit-looks";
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
      icon={<ZapIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-4 py-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
              {t("hosts.scrollbackBufferLabel")}
              <HostDefaultBadge settingKey="scrollback" />
            </label>
            <span className="text-small text-fg-dim tabular-nums">
              {form.scrollback.toLocaleString()} {t("hosts.scrollbackMaxLines")}
            </span>
          </div>
          <Slider
            aria-label={t("hosts.scrollbackBufferLabel")}
            min={1000}
            max={100000}
            step={1000}
            value={[form.scrollback]}
            onValueChange={([v]) => setField("scrollback", v)}
          />
        </div>
        <SettingRow
          label={t("hosts.enableAutoTmux")}
          defaultKey="autoTmux"
          description={
            <>
              {t("hosts.enableAutoTmuxDesc")}{" "}
              <a
                href={docsUrl("terminalGuideSessionsThatSurvive")}
                target="_blank"
                rel="noreferrer"
                className="text-link hover:underline"
              >
                {t("hosts.docsLink")}
              </a>
            </>
          }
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
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
            {t("hosts.localEchoLabel")}
            <HostDefaultBadge settingKey="localEcho" />
          </label>
          <Select2
            value={form.localEcho}
            onChange={(e) =>
              setField("localEcho", e.target.value as "off" | "auto" | "on")
            }
            className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
          >
            <option value="off">{t("hosts.localEchoOff")}</option>
            <option value="auto">{t("hosts.localEchoAuto")}</option>
            <option value="on">{t("hosts.localEchoOn")}</option>
          </Select2>
          <p className="text-small text-fg-dim">
            {t("hosts.localEchoDesc")}{" "}
            <a
              href={docsUrl("terminalGuideAppearance")}
              target="_blank"
              rel="noreferrer"
              className="text-link hover:underline"
            >
              {t("hosts.docsLink")}
            </a>
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
            {t("hosts.linkClickBehaviorLabel")}
            <HostDefaultBadge settingKey="linkClickBehavior" />
          </label>
          <Select2
            value={form.linkClickBehavior}
            onChange={(e) =>
              setField(
                "linkClickBehavior",
                e.target.value as "confirm" | "direct" | "modifier",
              )
            }
            className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
          >
            <option value="confirm">
              {t("hosts.linkClickBehaviorConfirm")}
            </option>
            <option value="direct">{t("hosts.linkClickBehaviorDirect")}</option>
            <option value="modifier">
              {t("hosts.linkClickBehaviorModifier")}
            </option>
          </Select2>
          <p className="text-small text-fg-dim">
            {t("hosts.linkClickBehaviorDesc")}
          </p>
        </div>
        <div
          className={`grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 ${kit.lineTop}`}
        >
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
              {t("hosts.fastScrollModifierLabel")}
              <HostDefaultBadge settingKey="fastScrollModifier" />
            </label>
            <Select2
              value={form.fastScrollModifier}
              onChange={(e) =>
                setField(
                  "fastScrollModifier",
                  e.target.value as FastScrollModifier,
                )
              }
              className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
            >
              {FAST_SCROLL_MODIFIERS.map((m) => (
                <option key={m.value} value={m.value}>
                  {t(m.labelKey)}
                </option>
              ))}
            </Select2>
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
                {t("hosts.fastScrollSensitivityLabel")}
                <HostDefaultBadge settingKey="fastScrollSensitivity" />
              </label>
              <span className="text-small text-fg-dim tabular-nums">
                {form.fastScrollSensitivity}
              </span>
            </div>
            <Slider
              aria-label={t("hosts.fastScrollSensitivityLabel")}
              min={1}
              max={10}
              step={1}
              value={[form.fastScrollSensitivity]}
              onValueChange={([v]) => setField("fastScrollSensitivity", v)}
            />
          </div>
        </div>
        {form.autoMosh && (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-1 text-small font-strong text-fg-dim">
              {t("hosts.moshCommandLabel")}
              <HostDefaultBadge settingKey="moshCommand" />
            </label>
            <Input
              placeholder="mosh"
              value={form.moshCommand}
              onChange={(e) => setField("moshCommand", e.target.value)}
            />
          </div>
        )}
      </div>
    </SectionCard>
  );
}
