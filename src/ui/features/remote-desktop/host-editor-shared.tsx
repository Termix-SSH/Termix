import type { ReactNode } from "react";
import { HOST_PROTOCOL_SECRET_KEPT, useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Select } from "@/components/select";
import { docsUrl } from "@/lib/docs";
import type { RemoteDesktopForm, RemoteFormSetField } from "./remote-form";

export type HostEditorForm = RemoteDesktopForm;
export type HostEditorSetField = RemoteFormSetField;

export type GuacFieldSetter = (key: string, value: unknown) => void;

/** What every protocol tab of the host editor gets. */
export interface HostEditorTabProps {
  /** False in the simple host editor: connection and login only. */
  advanced?: boolean;
  /** False to leave out the connection and login cards shown elsewhere. */
  basic?: boolean;
  form: HostEditorForm;
  setField: HostEditorSetField;
  setGuacField: GuacFieldSetter;
  credentials?: { id: string; name: string; username: string }[];
}

/** The docs link at the right of a card heading. */
export function DocsAction({ page }: { page: Parameters<typeof docsUrl>[0] }) {
  const { t } = useTranslation();
  return <DocsLink href={docsUrl(page)} label={t("hosts.docsLink")} />;
}

export function ConnectionCard({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t("hosts.guac.connection")}
      icon={null}
      action={<DocsAction page="remoteDesktop" />}
    >
      {children}
    </SectionCard>
  );
}

type LoginProtocol = "rdp" | "vnc" | "ard" | "telnet" | "rustdesk";

/** A password that shows it is saved without ever showing it. */
export function RemotePasswordField({
  protocol,
  label,
  hint,
  form,
  setField,
}: {
  protocol: LoginProtocol;
  label: string;
  hint?: string;
  form: HostEditorForm;
  setField: HostEditorSetField;
}) {
  const { t } = useTranslation();
  const name = `${protocol}Password` as const;
  const saved = form[name] === HOST_PROTOCOL_SECRET_KEPT;
  return (
    <FormRow label={label} hint={hint}>
      <PasswordInput
        placeholder={saved ? t("hosts.guac.passwordSaved") : "••••••••"}
        value={saved ? "" : form[name]}
        onFocus={() => {
          if (saved) setField(name, "");
        }}
        onChange={(e) => setField(name, e.target.value)}
        onGenerate={(value) => setField(name, value)}
      />
    </FormRow>
  );
}

/** The login of a protocol: typed in (`children`), a saved credential or none. */
export function RemoteLoginCard({
  protocol,
  allowNone = false,
  form,
  setField,
  credentials = [],
  children,
  after,
}: Pick<HostEditorTabProps, "form" | "setField" | "credentials"> & {
  protocol: LoginProtocol;
  allowNone?: boolean;
  children: ReactNode;
  /** Fields a typed login and a saved one both have. */
  after?: ReactNode;
}) {
  const { t } = useTranslation();
  const authType = `${protocol}AuthType` as const;
  const credentialId = `${protocol}CredentialId` as const;
  const canPick = credentials.length > 0;
  const none = allowNone && form[authType] === "none";
  const choices = [
    ["direct", "authTypeDirect"],
    ...(canPick ? [["credential", "authTypeCredential"] as const] : []),
    ...(allowNone ? [["none", "authTypeNone"] as const] : []),
  ] as const;

  return (
    <SectionCard title={t("hosts.guac.authentication")} icon={null}>
      {choices.length > 1 && (
        <FormRow label={t("hosts.guac.authMethod")}>
          <ButtonGroup label={t("hosts.guac.authMethod")}>
            {choices.map(([value, label]) => (
              <Button
                key={value}
                type="button"
                aria-pressed={form[authType] === value}
                onClick={() => setField(authType, value as "direct")}
              >
                {t(`hosts.guac.${label}`)}
              </Button>
            ))}
          </ButtonGroup>
        </FormRow>
      )}
      {none ? (
        <p className="text-small text-fg-dim">
          {t("hosts.guac.authTypeNoneDesc")}
        </p>
      ) : canPick && form[authType] === "credential" ? (
        <FormRow label={t("hosts.guac.storedCredential")}>
          <Select
            value={form[credentialId]}
            onChange={(e) => setField(credentialId, e.target.value)}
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
        children
      )}
      {!none && after}
    </SectionCard>
  );
}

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
    // A row names its field only when the field is its one child.
    return (
      <FormRow label={t(`hosts.guac.${label}`)}>
        {hint ? (
          <>
            {field}
            <p className="text-small text-fg-dim">{t(`hosts.guac.${hint}`)}</p>
          </>
        ) : (
          field
        )}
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
