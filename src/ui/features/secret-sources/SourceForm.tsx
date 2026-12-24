import { useId, useState } from "react";
import { toast } from "sonner";
import { useCurrentUser, usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { UploadIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import {
  credentialComplete,
  KIND_SPECS,
  serializeCredential,
  SOURCES_CHANGED_EVENT,
  specFor,
  type KindField,
  type SecretSource,
} from "./types";
import { apiErrorMessage } from "@/lib/error-message";

const MAX_FILE_BYTES = 1024 * 1024;

async function fileValue(file: File, as: KindField["file"]): Promise<string> {
  if (as === "text") return file.text();
  let binary = "";
  for (const byte of new Uint8Array(await file.arrayBuffer())) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** One part of a source's login: typed, or read from a file. */
function CredentialField({
  id,
  field,
  value,
  saved,
  onChange,
}: {
  id: string;
  field: KindField;
  value: string;
  saved: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [fileName, setFileName] = useState("");
  const Field = field.secret ? PasswordInput : Input;

  const pick = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      toast.error(t("fileTooLarge"));
      return;
    }
    onChange(await fileValue(file, field.file));
    setFileName(file.name);
  };

  return (
    <FormRow
      label={t(field.labelKey)}
      htmlFor={id}
      hint={saved && field.secret ? t("tokenKeep") : undefined}
    >
      {field.file ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button asChild>
            <label>
              <UploadIcon />
              {t("filePick")}
              <input
                id={id}
                type="file"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void pick(file);
                  event.target.value = "";
                }}
              />
            </label>
          </Button>
          {value && (
            <>
              <span className="min-w-0 truncate text-small text-fg-dim">
                {fileName}
              </span>
              <Button variant="ghost" onClick={() => onChange("")}>
                {t("common.clear")}
              </Button>
            </>
          )}
        </div>
      ) : (
        <Field
          id={id}
          autoComplete="new-password"
          spellCheck={false}
          placeholder={field.placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </FormRow>
  );
}

/** Add or edit one secret source. */
export function SourceForm({
  source,
  onDone,
}: {
  source: SecretSource | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const isAdmin = !!useCurrentUser()?.isAdmin;
  const ids = useId();
  const [kind, setKind] = useState(source?.kind ?? KIND_SPECS[0].kind);
  const [name, setName] = useState(source?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(
    source?.baseUrl ?? KIND_SPECS[0].defaultUrl,
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [shared, setShared] = useState(source?.shared ?? false);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const spec = specFor(kind) ?? KIND_SPECS[0];
  const token = serializeCredential(spec, values);
  const incomplete =
    !name.trim() ||
    !baseUrl.trim() ||
    ((!source || !!token) && !credentialComplete(spec, values));

  const chooseKind = (next: string) => {
    setKind(next);
    setValues({});
    // Keeps an address the person typed.
    if (!baseUrl || baseUrl === spec.defaultUrl) {
      setBaseUrl(specFor(next)?.defaultUrl ?? "");
    }
  };

  const save = async () => {
    setTouched(true);
    if (incomplete || saving) return;
    setSaving(true);
    const body = {
      name,
      baseUrl,
      shared,
      ...(token ? { token } : {}),
    };
    try {
      if (source) await api.put(`/${source.id}`, body);
      else await api.post("/", { ...body, kind });
      toast.success(t("saved"));
      window.dispatchEvent(new Event(SOURCES_CHANGED_EVENT));
      onDone();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const credentialField = (field: KindField) => (
    <CredentialField
      key={`${kind}-${field.key}`}
      id={`${ids}-${field.key}`}
      field={field}
      value={values[field.key] ?? ""}
      saved={!!source}
      onChange={(value) =>
        setValues((before) => ({ ...before, [field.key]: value }))
      }
    />
  );
  const advanced = spec.fields.filter((field) => field.advanced);

  return (
    <FormPage
      title={source ? t("editTitle", { name: source.name }) : t("new")}
      subPage
      onCancel={onDone}
      actions={
        <Button variant="primary" busy={saving} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      }
      status={touched && incomplete && <ErrorLine>{t("required")}</ErrorLine>}
      end={
        <Button variant="ghost" disabled={saving} onClick={onDone}>
          {t("common.cancel")}
        </Button>
      }
    >
      <SectionCard title={t("sourceSection")}>
        <FormRow
          label={t("kindLabel")}
          hint={
            <>
              {t(`kindHints.${spec.kind}`)}{" "}
              <code translate="no" className="font-mono break-all">
                {spec.example}
              </code>
            </>
          }
        >
          <Select
            aria-label={t("kindLabel")}
            value={spec.kind}
            disabled={!!source}
            onValueChange={chooseKind}
            options={KIND_SPECS.map((entry) => ({
              value: entry.kind,
              label: t(`kinds.${entry.kind}`),
            }))}
          />
        </FormRow>
        <FormRow label={t("nameLabel")} htmlFor={`${ids}-name`}>
          <Input
            id={`${ids}-name`}
            placeholder={t("namePlaceholder")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormRow>
        <FormRow label={t(spec.urlLabelKey)} htmlFor={`${ids}-url`}>
          <Input
            id={`${ids}-url`}
            autoComplete="off"
            spellCheck={false}
            placeholder={spec.urlPlaceholder}
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </FormRow>
        {spec.fields.filter((field) => !field.advanced).map(credentialField)}
        {(isAdmin || source?.shared) && (
          <FormRow label={t("sharedLabel")}>
            <Switch
              aria-label={t("sharedLabel")}
              checked={shared}
              onCheckedChange={setShared}
            />
          </FormRow>
        )}
        {advanced.length > 0 && (
          <AdvancedBlock>{advanced.map(credentialField)}</AdvancedBlock>
        )}
      </SectionCard>
    </FormPage>
  );
}
