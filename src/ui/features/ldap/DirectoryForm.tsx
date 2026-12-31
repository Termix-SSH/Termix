import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { FormActionRow } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { CheckIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { InlineView } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { withPluginContext } from "@/plugin-host/scope";
import { RequiredLabel } from "../sso/RequiredLabel";
import { anyErrorMessage } from "@/lib/error-message";
import {
  ldapApi,
  testMessage,
  type Directory,
  type DirectoryConfig,
  type DirectoryKind,
  type DirectoryTestResult,
} from "./ldap-api";

type Security = "ldaps" | "starttls" | "none";

const PORTS: Record<Security, string> = {
  ldaps: "636",
  starttls: "389",
  none: "389",
};

const PRESET_FIELDS = [
  "userSearchFilter",
  "usernameAttribute",
  "groupFilter",
] as const;
const PRESETS: Record<
  DirectoryKind,
  Record<(typeof PRESET_FIELDS)[number], string>
> = {
  // The long number makes the server follow groups inside groups.
  ad: {
    userSearchFilter:
      "(&(objectCategory=person)(objectClass=user)(sAMAccountName={{username}}))",
    usernameAttribute: "sAMAccountName",
    groupFilter: "(member:1.2.840.113556.1.4.1941:={{dn}})",
  },
  ldap: {
    userSearchFilter: "(uid={{username}})",
    usernameAttribute: "uid",
    groupFilter: "(member={{dn}})",
  },
};

const TEXT_FIELDS = [
  "host",
  "bindDN",
  "userSearchBase",
  "userSearchFilter",
  "usernameAttribute",
  "groupSearchBase",
  "groupFilter",
  "adminGroup",
  "defaultRoles",
  "roleMap",
  "allowedUsers",
  "tlsCaCert",
] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Fields = Record<TextField | "port" | "bindPassword", string>;

const ADVANCED_FIELDS: Array<keyof Fields> = [
  "userSearchFilter",
  "usernameAttribute",
];

function fieldsOf(directory: Directory | null, kind: DirectoryKind): Fields {
  const from: Partial<DirectoryConfig> = directory?.config ?? PRESETS[kind];
  const fields = {
    port: String(directory?.config.port ?? PORTS.ldaps),
    bindPassword: "",
  } as Fields;
  for (const key of TEXT_FIELDS) fields[key] = from[key] ?? "";
  return fields;
}

function securityOf(directory: Directory | null): Security {
  if (!directory || directory.config.useTLS) return "ldaps";
  return directory.config.startTLS ? "starttls" : "none";
}

function DirectoryFormView({
  directory,
  kind,
  name,
  onNameChange,
  typeSelect,
  title,
  onClose,
  onSaved,
}: {
  /** Null for a new one. */
  directory: Directory | null;
  /** The preset a new directory starts from. */
  kind: DirectoryKind;
  name: string;
  onNameChange: (name: string) => void;
  typeSelect: ReactNode;
  title: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const [fields, setFields] = useState(() => fieldsOf(directory, kind));
  const [security, setSecurity] = useState(() => securityOf(directory));
  const [skipVerify, setSkipVerify] = useState(
    !!directory?.config.tlsSkipVerify,
  );
  // What was last tried: a test needs everything but the name.
  const [tried, setTried] = useState<"save" | "test" | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [result, setResult] = useState<DirectoryTestResult | null>(null);
  const [error, setError] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Another type picked for a new one: the preset follows, typed text stays.
  const [preset, setPreset] = useState(kind);
  if (kind !== preset) {
    setPreset(kind);
    setFields((before) => {
      const next = { ...before };
      for (const key of PRESET_FIELDS) {
        if (before[key] === PRESETS[preset][key])
          next[key] = PRESETS[kind][key];
      }
      return next;
    });
  }

  const changed = () => {
    setResult(null);
    setError("");
  };
  const set = (key: keyof Fields, value: string) => {
    setFields((before) => ({ ...before, [key]: value }));
    changed();
  };
  const chooseSecurity = (next: Security) => {
    setSecurity(next);
    // Keeps a port the person typed.
    if (fields.port === PORTS[security]) set("port", PORTS[next]);
    changed();
  };

  const required = new Set<keyof Fields>([
    "host",
    "port",
    "bindDN",
    "userSearchBase",
    ...ADVANCED_FIELDS,
    ...(directory?.hasBindPassword ? [] : (["bindPassword"] as const)),
    ...(fields.adminGroup.trim() || fields.roleMap.trim()
      ? (["groupSearchBase"] as const)
      : []),
  ]);
  const missing = (key: keyof Fields) =>
    required.has(key) && !fields[key].trim();
  const incomplete = [...required].some(missing);

  const config = () => {
    const out: Record<string, unknown> = {
      port: Number(fields.port),
      useTLS: security === "ldaps",
      startTLS: security === "starttls",
      tlsSkipVerify: security !== "none" && skipVerify,
    };
    for (const key of TEXT_FIELDS) out[key] = fields[key].trim();
    if (fields.bindPassword) out.bindPassword = fields.bindPassword;
    return out as unknown as DirectoryConfig;
  };

  /** Shows what is missing. False when the form can be sent. */
  const blocked = (action: "save" | "test") => {
    setTried(action);
    changed();
    if (ADVANCED_FIELDS.some(missing)) setAdvancedOpen(true);
    return incomplete || (action === "save" && !name.trim());
  };

  const test = async () => {
    if (blocked("test")) return;
    setBusy("test");
    try {
      setResult(await ldapApi.test({ id: directory?.id, config: config() }));
    } catch (failure) {
      setError(anyErrorMessage(failure, t("test.failed")));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (blocked("save")) return;
    setBusy("save");
    const input = { name: name.trim(), config: config() };
    try {
      if (directory) await ldapApi.update(directory.id, input);
      else await ldapApi.create(input);
      toast.success(t("providers.saved"));
      onSaved();
      onClose();
    } catch (failure) {
      setError(anyErrorMessage(failure, t("providers.saveFailed")));
      setBusy(null);
    }
  };

  const rowError = (key: keyof Fields) =>
    tried && missing(key)
      ? t(key === "groupSearchBase" ? "form.groupBaseNeeded" : "form.needed")
      : undefined;

  const marked = (key: keyof Fields, label: string) =>
    required.has(key) ? <RequiredLabel>{label}</RequiredLabel> : label;

  const text = (
    key: TextField | "port",
    label: string,
    placeholder: string,
    hint?: string,
  ) => (
    <FormRow
      label={marked(key, label)}
      htmlFor={`${ids}-${key}`}
      hint={hint}
      error={rowError(key)}
    >
      <Input
        id={`${ids}-${key}`}
        className={key === "port" ? "w-1/3" : undefined}
        inputMode={key === "port" ? "numeric" : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={fields[key]}
        onChange={(event) => set(key, event.target.value)}
      />
    </FormRow>
  );
  const area = (
    key: TextField,
    label: string,
    placeholder: string,
    hint?: string,
  ) => (
    <FormRow label={label} htmlFor={`${ids}-${key}`} hint={hint}>
      <Textarea
        id={`${ids}-${key}`}
        className="font-mono resize-y"
        rows={3}
        spellCheck={false}
        placeholder={placeholder}
        value={fields[key]}
        onChange={(event) => set(key, event.target.value)}
      />
    </FormRow>
  );

  const ad = kind === "ad";
  const nameMissing = tried === "save" && !name.trim();
  const status = error ? (
    <ErrorLine>{error}</ErrorLine>
  ) : (tried && incomplete) || nameMissing ? (
    <ErrorLine>{t("form.required")}</ErrorLine>
  ) : result?.ok ? (
    <p role="status" className="flex items-center gap-1 text-small text-fg">
      <CheckIcon className="size-icon shrink-0" />
      {testMessage(result, t)}
    </p>
  ) : (
    result && <ErrorLine>{testMessage(result, t)}</ErrorLine>
  );

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      header={
        <FormActionRow
          title={title}
          actions={
            <>
              <Button
                variant="primary"
                busy={busy === "save"}
                onClick={() => void save()}
              >
                {t("common.save")}
              </Button>
              <Button busy={busy === "test"} onClick={() => void test()}>
                {t("test.button")}
              </Button>
            </>
          }
          status={status}
          end={
            <>
              <DocsLink page="" />
              <Button variant="ghost" onClick={onClose}>
                {t("common.cancel")}
              </Button>
            </>
          }
        />
      }
    >
      <SectionCard title={t("providers.sectionConnection")}>
        {typeSelect}
        <FormRow
          label={<RequiredLabel>{t("form.name")}</RequiredLabel>}
          htmlFor={`${ids}-name`}
          hint={t("form.nameHint")}
          error={nameMissing ? t("form.needed") : undefined}
        >
          <Input
            id={`${ids}-name`}
            placeholder={t("providers.namePlaceholder")}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
          />
        </FormRow>
        {text(
          "host",
          t("form.server"),
          ad ? "dc1.example.com" : "ldap.example.com",
        )}
        <FormRow
          label={t("form.security")}
          hint={security === "none" ? t("form.securityNoneHint") : undefined}
        >
          <Select
            aria-label={t("form.security")}
            value={security}
            onValueChange={(value) => chooseSecurity(value as Security)}
            options={[
              { value: "ldaps", label: "LDAPS" },
              { value: "starttls", label: "StartTLS" },
              { value: "none", label: t("form.securityNone") },
            ]}
          />
        </FormRow>
        {text("port", t("fields.port"), PORTS[security])}
        {text(
          "bindDN",
          t("form.bindDn"),
          ad
            ? "CN=Termix,OU=Services,DC=example,DC=com"
            : "cn=termix,ou=services,dc=example,dc=com",
          t("form.bindDnHint"),
        )}
        <FormRow
          label={marked("bindPassword", t("form.bindPassword"))}
          htmlFor={`${ids}-password`}
          hint={directory?.hasBindPassword ? t("fields.secretKeep") : undefined}
          error={rowError("bindPassword")}
        >
          <PasswordInput
            id={`${ids}-password`}
            autoComplete="new-password"
            value={fields.bindPassword}
            onChange={(event) => set("bindPassword", event.target.value)}
          />
        </FormRow>
      </SectionCard>

      <SectionCard title={t("form.sectionPeople")}>
        {text(
          "userSearchBase",
          t("form.userSearchBase"),
          ad ? "DC=example,DC=com" : "ou=people,dc=example,dc=com",
          t("form.userSearchBaseHint"),
        )}
        {text(
          "adminGroup",
          t("form.adminGroup"),
          "termix-admins",
          t("form.adminGroupHint"),
        )}
        {text(
          "groupSearchBase",
          t("form.groupSearchBase"),
          ad ? "DC=example,DC=com" : "ou=groups,dc=example,dc=com",
          t("form.groupSearchBaseHint"),
        )}
        <AdvancedBlock open={advancedOpen} onOpenChange={setAdvancedOpen}>
          {text(
            "userSearchFilter",
            t("form.userSearchFilter"),
            PRESETS[kind].userSearchFilter,
            t("form.userSearchFilterHint", { placeholder: "{{username}}" }),
          )}
          {text(
            "usernameAttribute",
            t("form.usernameAttribute"),
            PRESETS[kind].usernameAttribute,
            t("form.usernameAttributeHint"),
          )}
          {text(
            "groupFilter",
            t("form.groupFilter"),
            PRESETS.ldap.groupFilter,
            t("form.groupFilterHint", { placeholder: "{{dn}}" }),
          )}
          {area(
            "allowedUsers",
            t("form.allowedUsers"),
            "alice\nbob",
            t("form.allowedUsersHint"),
          )}
          {text(
            "defaultRoles",
            t("fields.defaultRoles"),
            "support, readonly",
            t("fields.defaultRolesDesc"),
          )}
          {area(
            "roleMap",
            t("fields.roleMap"),
            "helpdesk:support",
            t("fields.roleMapDesc"),
          )}
          {security !== "none" && (
            <>
              {area(
                "tlsCaCert",
                t("fields.tlsCaCert"),
                "-----BEGIN CERTIFICATE-----",
                t("fields.tlsCaCertDesc"),
              )}
              <FormRow
                label={t("fields.tlsSkipVerify")}
                hint={t("fields.tlsSkipVerifyDesc")}
              >
                <Switch
                  aria-label={t("fields.tlsSkipVerify")}
                  checked={skipVerify}
                  onCheckedChange={(on) => {
                    setSkipVerify(on);
                    changed();
                  }}
                />
              </FormRow>
            </>
          )}
        </AdvancedBlock>
      </SectionCard>
    </InlineView>
  );
}

/** Add or edit one LDAP or Active Directory server. */
export const DirectoryForm = withPluginContext("ldap", DirectoryFormView);
