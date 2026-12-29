import {
  DocsAction,
  type GuacFieldSetter,
  type HostEditorForm,
} from "@/features/remote-desktop/host-editor-shared";
import { useTranslation } from "@/app-api";
import { readSound, soundSettings, type RdpSound } from "@/types/rdp-sound";
import { SOUND_OPTIONS } from "./sound-options";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Select } from "@/components/select";
const LAYOUTS = [
  "en-us-qwerty",
  "en-gb-qwerty",
  "de-de-qwertz",
  "de-ch-qwertz",
  "fr-fr-azerty",
  "fr-be-azerty",
  "it-it-qwerty",
  "sv-se-qwerty",
  "ja-jp-qwerty",
  "pt-br-qwerty",
  "es-es-qwerty",
  "es-latam-qwerty",
  "pt-pt-qwerty",
  "fr-ch-qwertz",
  "da-dk-qwerty",
  "no-no-qwerty",
  "pl-pl-qwerty",
  "hu-hu-qwertz",
  "ro-ro-qwerty",
  "tr-tr-qwerty",
];

/** The rows for display settings. Labels are the names under `hosts.guac`. */
export function useGuacFields(
  form: HostEditorForm,
  setGuacField: GuacFieldSetter,
) {
  const { t } = useTranslation();
  const config = form.guacamoleConfig;

  const text = (
    name: string,
    label: string,
    {
      hint,
      ...input
    }: { type?: "number"; placeholder?: string; hint?: string } = {},
  ) => {
    const field = (
      <Input
        {...input}
        value={(config[name] as string | number) ?? ""}
        onChange={(e) => setGuacField(name, e.target.value)}
      />
    );
    return (
      <FormRow
        label={t(`hosts.guac.${label}`)}
        hint={hint && t(`hosts.guac.${hint}`)}
      >
        {field}
      </FormRow>
    );
  };

  const toggle = (name: string, label: string, onByDefault = false) => (
    <SettingRow
      label={t(`hosts.guac.${label}`)}
      description={t(`hosts.guac.${label}Desc`)}
    >
      <FakeSwitch
        checked={onByDefault ? config[name] !== false : !!config[name]}
        onChange={(on) => setGuacField(name, on)}
      />
    </SettingRow>
  );

  /** Options are a value and its name under `hosts.guac.options`, or text. */
  const select = (
    name: string,
    label: string,
    options: { value: string; name?: string; text?: string }[],
  ) => (
    <FormRow label={t(`hosts.guac.${label}`)}>
      <Select
        value={(config[name] as string | number) ?? "auto"}
        onChange={(e) => setGuacField(name, e.target.value)}
      >
        <option value="auto">{t("hosts.guac.options.auto")}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.name
              ? t(`hosts.guac.options.${option.name}`)
              : (option.text ?? option.value)}
          </option>
        ))}
      </Select>
    </FormRow>
  );

  return {
    text,
    toggle,
    select,
    size: (hint?: string) => (
      <>
        {text("width", "width", { type: "number", placeholder: "Auto" })}
        {text("height", "height", {
          type: "number",
          placeholder: "Auto",
          hint,
        })}
      </>
    ),
    colorDepth: ({ eightBit = true } = {}) =>
      select("color-depth", "colorDepth", [
        ...(eightBit || String(config["color-depth"]) === "8"
          ? [{ value: "8", name: "color8" }]
          : []),
        { value: "16", name: "color16" },
        { value: "24", name: "color24" },
        { value: "32", name: "color32" },
      ]),
    sound: () => (
      <FormRow label={t("hosts.guac.sound")} hint={t("hosts.guac.soundDesc")}>
        <Select
          value={readSound(config) ?? "auto"}
          onChange={(e) => {
            const picked = e.target.value;
            const settings = soundSettings(
              picked === "auto" ? null : (picked as RdpSound),
            );
            for (const [name, value] of Object.entries(settings)) {
              setGuacField(name, value);
            }
          }}
        >
          <option value="auto">{t("hosts.guac.options.auto")}</option>
          {SOUND_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </Select>
      </FormRow>
    ),
    resizeMethod: () =>
      select("resize-method", "resizeMethod", [
        { value: "display-update", name: "displayUpdate" },
        { value: "reconnect", name: "reconnect" },
      ]),
    serverLayout: () =>
      select("server-layout", "serverLayout", [
        ...LAYOUTS.map((value) => ({ value })),
        { value: "failsafe", name: "failsafe" },
      ]),
    clipboardCard: () => (
      <SectionCard title={t("hosts.guac.clipboard")} icon={null}>
        {select("normalize-clipboard", "normalizeLineEndings", [
          { value: "preserve", name: "preserve" },
          { value: "unix", name: "unix" },
          { value: "windows", name: "windows" },
        ])}
        {toggle("disable-copy", "disableCopy")}
        {toggle("disable-paste", "disablePaste")}
      </SectionCard>
    ),
    recordingCard: ({ mouse = true } = {}) => (
      <SectionCard
        title={t("hosts.guac.sessionRecording")}
        icon={null}
        action={<DocsAction page="remoteDesktopRecording" />}
      >
        {toggle("recording-exclude-output", "excludeOutput")}
        {mouse && toggle("recording-exclude-mouse", "excludeMouse")}
        {toggle("recording-include-keys", "includeKeystrokes")}
      </SectionCard>
    ),
  };
}
