import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { hostSourceError, saveHostSource } from "@/api/host-sources-api";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { SelectField, TextField } from "@/components/form-fields";
import { FormPage } from "@/components/form-page";
import { ErrorLine } from "@/components/form-row";
import { SearchIcon, ServerIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { useCredentialOptions } from "@/hosts/editor/use-credential-options";
import { useShell } from "@/shell/controller/shell-context";
import type {
  HostSourceInfo,
  SourceField,
  SourceTypeInfo,
} from "@/types/host-sources";
import { MachineList } from "./MachineList";
import { sourceSettings, type SourceSettings } from "./source-settings";
import { SourceNewHosts } from "./SourceNewHosts";
import { SourceSync } from "./SourceSync";
import { TypeField } from "./TypeField";
import { useSourcePreview } from "./use-source-preview";

/** What the type's fields still need, and which saved secrets still count. */
function fieldState(
  type: SourceTypeInfo | undefined,
  config: Record<string, unknown>,
  source: HostSourceInfo | null,
) {
  const fields = type?.fields ?? [];
  // A saved key only goes to the server it was saved for.
  const sameServer = fields.every(
    (field) =>
      !field.bindsSecrets ||
      String(config[field.key] ?? "").trim() === source?.config[field.key],
  );
  const savedSecrets = (sameServer && source?.savedSecrets) || [];
  const ready =
    !!type &&
    fields.every(
      (field) =>
        !field.required ||
        !!(config[field.key] || field.default) ||
        savedSecrets.includes(field.key),
    );
  return { savedSecrets, ready };
}

/** The settings, with a login chosen for a new source that has none yet. */
function withLogin(
  settings: SourceSettings,
  credentials: number,
): SourceSettings {
  const fallback = credentials ? "credential" : "none";
  return { ...settings, authType: settings.authType || fallback };
}

/** What the sign in choice still asks for. */
function loginState(
  settings: SourceSettings,
  credentials: { id: string; username: string }[],
  source: HostSourceInfo | null,
) {
  const usesCredential = settings.authType === "credential";
  const credential = credentials.find(({ id }) => id === settings.credentialId);
  // A credential brings its own name, unless it has none.
  const nameless = !!credential && !credential.username;
  return {
    credentialId: usesCredential ? Number(settings.credentialId) : null,
    needsCredential: usesCredential && !settings.credentialId,
    asksUsername: !usesCredential || !!source?.username || nameless,
    nameless,
  };
}

/** The user name a save sends. */
function sentUsername(
  settings: SourceSettings,
  login: ReturnType<typeof loginState>,
  fallback: string,
): string {
  if (!login.asksUsername) return "";
  return login.nameless ? settings.username || fallback : settings.username;
}

/** Turns a failed request into its message and marks the field it is about. */
function useSourceErrors() {
  const { t } = useTranslation();
  const [wrongField, setWrongField] = useState<string | null>(null);
  const errorText = useCallback(
    (error: unknown, fallback: string) => {
      const { message, field } = hostSourceError(error);
      setWrongField(field);
      if (message) return t(message.key, message.params);
      return t(field ? "hostSources.checkFields" : fallback);
    },
    [t],
  );
  return { wrongField, setWrongField, errorText };
}

/** Add a source or change one: what to read, which machines, and how. */
export function SourceForm({
  types,
  type: typeProp,
  preset,
  source,
  onCancel,
  onSaved,
}: {
  types: SourceTypeInfo[];
  type?: string;
  /** Fields the caller already knows, like which host. */
  preset?: Record<string, unknown>;
  source: HostSourceInfo | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const hosts = useShell((shell) => shell.hosts);
  const credentials = useCredentialOptions();
  const { wrongField, setWrongField, errorText } = useSourceErrors();
  const preview = useSourcePreview((error) =>
    errorText(error, "hostSources.readFailed"),
  );

  const [typeId, setTypeId] = useState(
    source?.type ?? (typeProp || (types.length === 1 ? types[0].id : "")),
  );
  const [name, setName] = useState(source?.name ?? "");
  const [config, setConfig] = useState<Record<string, unknown>>(
    source?.config ?? preset ?? {},
  );
  const [chosen, setSettings] = useState(() => sourceSettings(source));
  // With no saved login to pick, a new source starts without one.
  const settings = withLogin(chosen, credentials.length);
  const changeSettings = (patch: Partial<SourceSettings>) =>
    setSettings((current) => ({ ...current, ...patch }));
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  const type = types.find((entry) => entry.id === typeId);
  const { savedSecrets, ready } = fieldState(type, config, source);
  // A source left unnamed is called after its type.
  const sentName = name.trim() || t(type?.nameKey ?? "");

  const read = (values: Record<string, unknown>) => {
    setWrongField(null);
    void preview.read({
      ...(source ? { id: source.id } : {}),
      type: typeId,
      name: sentName,
      config: values,
    });
  };

  const hostName = (id: unknown) =>
    hosts.list.find((host) => host.id === String(id))?.name ?? "";
  // Only on opening: later changes read for themselves.
  useEffect(() => {
    if (preset && type) {
      const field = type.fields.find((entry) => entry.kind === "host");
      if (field) setName(hostName(preset[field.key]));
      if (ready) read(preset);
    }
    return preview.stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening, later changes read for themselves
  }, []);

  const change = (field: SourceField, value: unknown) => {
    const next = { ...config, [field.key]: value };
    setConfig(next);
    setWrongField(null);
    preview.forget();
    if (field.kind !== "host" || !value) return;
    if (!name) setName(hostName(value));
    if (fieldState(type, next, source).ready) read(next);
  };

  const pickType = (next: string) => {
    if (next === typeId) return;
    setTypeId(next);
    setConfig({});
    preview.forget();
  };

  const login = loginState(settings, credentials, source);
  const picks = preview.listing ? [...preview.picked] : undefined;

  const save = async () => {
    setSaving(true);
    setSaveError("");
    setWrongField(null);
    try {
      await saveHostSource(source?.id ?? null, {
        ...settings,
        type: typeId,
        name: sentName,
        config,
        credentialId: login.credentialId,
        username: sentUsername(settings, login, type?.defaultUsername ?? ""),
        picks,
      });
      onSaved();
    } catch (error) {
      setSaveError(errorText(error, "hostSources.saveFailed"));
      setSaving(false);
    }
  };

  return (
    <FormPage
      title={
        source
          ? t("hostSources.editTitle", { name: source.name })
          : t("hostSources.add")
      }
      subPage
      onCancel={onCancel}
      actions={
        <Button
          variant="primary"
          busy={saving}
          disabled={!ready || login.needsCredential || preview.reading}
          onClick={() => void save()}
        >
          {picks?.length
            ? t("hostSources.importCount", { count: picks.length })
            : t("common.save")}
        </Button>
      }
      status={saveError && <ErrorLine>{saveError}</ErrorLine>}
      end={
        <Button variant="ghost" disabled={saving} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      }
    >
      <SourceIdentity
        types={types}
        typeId={typeId}
        onPickType={source ? undefined : pickType}
        name={name}
        onName={setName}
        config={config}
        savedSecrets={savedSecrets}
        wrongField={wrongField}
        onField={change}
      />

      {type && (
        <Machines
          preview={preview}
          editing={!!source}
          ready={ready}
          onRead={() => read(config)}
        />
      )}
      {type && (
        <SourceNewHosts
          type={type}
          listedFolder={preview.listing?.folder}
          settings={settings}
          change={changeSettings}
          credentials={credentials}
          asksUsername={login.asksUsername}
        />
      )}
      {type && <SourceSync settings={settings} change={changeSettings} />}
    </FormPage>
  );
}

/** Which kind of source, what it needs to be read, and its name. */
function SourceIdentity({
  types,
  typeId,
  onPickType,
  name,
  onName,
  config,
  savedSecrets,
  wrongField,
  onField,
}: {
  types: SourceTypeInfo[];
  typeId: string;
  /** Left out for a saved source, whose type stays. */
  onPickType?: (typeId: string) => void;
  name: string;
  onName: (name: string) => void;
  config: Record<string, unknown>;
  savedSecrets: string[];
  wrongField: string | null;
  onField: (field: SourceField, value: unknown) => void;
}) {
  const { t } = useTranslation();
  const type = types.find((entry) => entry.id === typeId);
  const wrong = (key: string) =>
    wrongField === key ? t("hostSources.checkField") : undefined;
  const fieldFor = (field: SourceField) => (
    <TypeField
      key={field.key}
      field={field}
      value={config[field.key] || field.default}
      saved={savedSecrets.includes(field.key)}
      error={wrong(field.key)}
      onChange={(value) => onField(field, value)}
    />
  );
  const main = type?.fields.filter((field) => !field.advanced) ?? [];
  const advanced = type?.fields.filter((field) => field.advanced) ?? [];

  return (
    <SectionCard
      title={t("hostSources.source")}
      icon={<ServerIcon />}
      help={{ core: "importExport" }}
    >
      {onPickType && (
        <SelectField
          label={t("hostSources.type")}
          value={typeId}
          placeholder={t("hostSources.pickType")}
          onChange={onPickType}
          options={types.map((entry) => ({
            value: entry.id,
            label: t(entry.nameKey),
          }))}
        />
      )}
      {type && (
        <>
          {main.map(fieldFor)}
          <TextField
            label={t("hostSources.name")}
            placeholder={t(type.nameKey)}
            value={name}
            error={wrong("name")}
            onChange={onName}
          />
          {advanced.length > 0 && (
            <AdvancedBlock>{advanced.map(fieldFor)}</AdvancedBlock>
          )}
        </>
      )}
    </SectionCard>
  );
}

/** What the source holds, read on request, with the ones to import ticked. */
function Machines({
  preview,
  editing,
  ready,
  onRead,
}: {
  preview: ReturnType<typeof useSourcePreview>;
  editing: boolean;
  ready: boolean;
  onRead: () => void;
}) {
  const { t } = useTranslation();
  const { listing, picked, setPicked, reading, readError } = preview;
  return (
    <Card
      as="section"
      titleAs="h2"
      flush
      maxBodyHeight={420}
      title={
        listing
          ? t("hostSources.found", { count: listing.machines.length })
          : t("hostSources.machines")
      }
      icon={<SearchIcon />}
      actions={
        <Button
          variant="ghost"
          busy={reading}
          disabled={!ready}
          onClick={onRead}
        >
          {t(listing ? "hostSources.readAgain" : "hostSources.read")}
        </Button>
      }
    >
      {reading ? (
        <LoadingState compact />
      ) : readError ? (
        <div className="px-3 py-2">
          <ErrorLine>{readError}</ErrorLine>
        </div>
      ) : listing ? (
        <MachineList
          machines={listing.machines}
          picked={picked}
          onChange={setPicked}
        />
      ) : (
        <p className="px-3 py-2 text-normal text-fg-dim">
          {t(editing ? "hostSources.readHintSaved" : "hostSources.readHint")}
        </p>
      )}
    </Card>
  );
}
