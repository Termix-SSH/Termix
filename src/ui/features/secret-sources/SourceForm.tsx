import { useId, useState } from "react";
import { toast } from "sonner";
import { useCurrentUser, usePluginApi, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import {
  credentialComplete,
  errorMessage,
  KIND_SPECS,
  serializeCredential,
  SOURCES_CHANGED_EVENT,
  specFor,
  type SecretSource,
} from "./types";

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
  const incomplete =
    !name.trim() ||
    !baseUrl.trim() ||
    (!source && !credentialComplete(spec, values));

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
    const token = serializeCredential(spec, values);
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
      toast.error(errorMessage(error, t("saveFailed")));
    } finally {
      setSaving(false);
    }
  };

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
              <code className="font-mono break-all">{spec.example}</code>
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
        {spec.fields.map((field) => {
          const Field = field.secret ? PasswordInput : Input;
          return (
            <FormRow
              key={field.key}
              label={t(field.labelKey)}
              htmlFor={`${ids}-${field.key}`}
              hint={source && field.secret ? t("tokenKeep") : undefined}
            >
              <Field
                id={`${ids}-${field.key}`}
                autoComplete="new-password"
                spellCheck={false}
                placeholder={field.placeholder}
                value={values[field.key] ?? ""}
                onChange={(event) =>
                  setValues((before) => ({
                    ...before,
                    [field.key]: event.target.value,
                  }))
                }
              />
            </FormRow>
          );
        })}
        {(isAdmin || source?.shared) && (
          <FormRow label={t("sharedLabel")}>
            <Switch
              aria-label={t("sharedLabel")}
              checked={shared}
              onCheckedChange={setShared}
            />
          </FormRow>
        )}
      </SectionCard>
    </FormPage>
  );
}
