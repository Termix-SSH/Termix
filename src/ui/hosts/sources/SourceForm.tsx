import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import {
  Field,
  SecretField,
  SelectField,
  SwitchRow,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { FormPage } from "@/components/form-page";
import { ErrorLine } from "@/components/form-row";
import {
  FileDirectoryIcon,
  SearchIcon,
  ServerIcon,
  SyncIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import {
  hostSourceError,
  previewHostSource,
  saveHostSource,
} from "@/api/host-sources-api";
import { FolderPathPicker } from "@/hosts/FolderPathPicker";
import { HostParentPicker } from "@/hosts/HostParentPicker";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useCredentialOptions } from "@/hosts/editor/use-credential-options";
import { useFolderOptions } from "@/hosts/editor/use-folder-options";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import type {
  HostSourceInfo,
  SourceField,
  SourceListing,
  SourceOnGone,
  SourcePlacement,
  SourceTypeInfo,
} from "@/types/host-sources";
import { MachineList } from "./MachineList";
import { newMachines } from "@/hosts/sources/new-machines";

const INTERVALS = [15, 30, 60, 360, 720, 1440];
// Whoever wants one of these on every new host saves it as a credential.
const NEEDS_SECRET = ["password", "key"];

/** One field of the source type's own form. */
function TypeField({
  field,
  value,
  saved,
  error,
  onChange,
}: {
  field: SourceField;
  value: unknown;
  saved: boolean;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  const shared = {
    label: t(field.labelKey),
    hint: field.hintKey ? t(field.hintKey) : undefined,
    placeholder: field.placeholder,
    error,
    onChange,
  };
  const text = typeof value === "string" ? value : "";
  switch (field.kind) {
    case "switch":
      return (
        <SwitchRow
          label={shared.label}
          description={shared.hint}
          checked={value === true}
          onChange={onChange}
        />
      );
    case "host":
      return (
        <Field label={shared.label} hint={shared.hint} error={error}>
          <HostParentPicker
            value={value ? String(value) : ""}
            onChange={(id) => onChange(id ? Number(id) : null)}
            hosts={hosts.list}
            emptyLabel={t("hostSources.pickHost")}
          />
        </Field>
      );
    case "select":
      return (
        <SelectField
          {...shared}
          value={text}
          options={(field.options ?? []).map((option) => ({
            value: option.value,
            label: t(option.labelKey),
          }))}
        />
      );
    case "textarea":
      return <TextAreaField {...shared} value={text} mono />;
    case "secret": {
      const hint = saved ? t("hostSources.secretSaved") : shared.hint;
      return field.multiline ? (
        <TextAreaField {...shared} hint={hint} value={text} mono />
      ) : (
        <SecretField {...shared} hint={hint} value={text} />
      );
    }
    default:
      return <TextField {...shared} value={text} />;
  }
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
  const { hosts } = useShellController();
  const credentials = useCredentialOptions();
  const providers = useSshAuthProviders();
  const { folderPaths, folderMeta } = useFolderOptions(hosts.list);

  const [typeId, setTypeId] = useState(
    source?.type ?? (typeProp || (types.length === 1 ? types[0].id : "")),
  );
  const [name, setName] = useState(source?.name ?? "");
  const [config, setConfig] = useState<Record<string, unknown>>(
    source?.config ?? preset ?? {},
  );
  const [authType, setAuthType] = useState(source?.authType ?? "credential");
  const [credentialId, setCredentialId] = useState(
    source?.credentialId ? String(source.credentialId) : "",
  );
  const [username, setUsername] = useState(source?.username ?? "");
  const [folder, setFolder] = useState(source?.folder ?? "");
  const [placement, setPlacement] = useState<SourcePlacement>(
    source?.placement ?? "folder",
  );
  const [keepInSync, setKeepInSync] = useState(source?.keepInSync ?? true);
  const [interval, setInterval] = useState(source?.intervalMinutes ?? 60);
  const [onGone, setOnGone] = useState<SourceOnGone>(source?.onGone ?? "keep");

  const [listing, setListing] = useState<SourceListing | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [wrongField, setWrongField] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const type = types.find((entry) => entry.id === typeId);
  // A saved key only goes to the server it was saved for.
  const sameServer = (type?.fields ?? []).every(
    (field) =>
      !field.bindsSecrets ||
      String(config[field.key] ?? "").trim() === source?.config[field.key],
  );
  const savedSecrets = (sameServer && source?.savedSecrets) || [];
  const missing = (type?.fields ?? []).filter(
    (field) =>
      field.required &&
      !(config[field.key] ?? field.default) &&
      !savedSecrets.includes(field.key),
  );
  const ready = !!type && missing.length === 0;

  const errorText = useCallback(
    (error: unknown, fallback: string) => {
      const { message, field } = hostSourceError(error);
      setWrongField(field);
      if (message) return t(message.key, message.params);
      return t(field ? "hostSources.checkFields" : fallback);
    },
    [t],
  );

  // Only the answer to the newest request counts.
  const reads = useRef(0);
  const read = async (values: Record<string, unknown>, ofType = typeId) => {
    const mine = ++reads.current;
    setReading(true);
    setReadError("");
    setWrongField(null);
    try {
      const next = await previewHostSource({
        ...(source ? { id: source.id } : {}),
        type: ofType,
        name,
        config: values,
      });
      if (mine !== reads.current) return;
      setListing(next);
      setPicked(new Set(newMachines(next.machines).map(({ id }) => id)));
    } catch (error) {
      if (mine !== reads.current) return;
      setListing(null);
      setReadError(errorText(error, "hostSources.readFailed"));
    } finally {
      if (mine === reads.current) setReading(false);
    }
  };

  const hostName = (id: unknown) =>
    hosts.list.find((host) => host.id === String(id))?.name ?? "";
  // Only on opening: later changes read for themselves.
  useEffect(() => {
    if (preset && type) {
      const field = type.fields.find((entry) => entry.kind === "host");
      if (field) setName(hostName(preset[field.key]));
      if (ready) void read(preset);
    }
    return () => {
      reads.current = -1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening, later changes read for themselves
  }, []);

  const change = (field: SourceField, value: unknown) => {
    const next = { ...config, [field.key]: value };
    setConfig(next);
    setWrongField(null);
    // What was found belongs to the old settings.
    reads.current++;
    setReading(false);
    setListing(null);
    setReadError("");
    if (field.kind !== "host" || !value) return;
    if (!name) setName(hostName(value));
    const complete = type?.fields.every(
      (entry) => !entry.required || (next[entry.key] ?? entry.default),
    );
    if (complete) void read(next);
  };

  const credential = credentials.find(({ id }) => id === credentialId);
  // A credential brings its own name, unless it has none.
  const asksUsername =
    authType !== "credential" ||
    !!source?.username ||
    (!!credential && !credential.username);
  const defaultUsername = type?.defaultUsername ?? "";

  const incomplete =
    !ready ||
    !name.trim() ||
    (authType === "credential" && !credentialId) ||
    reading;
  const picks = listing ? [...picked] : undefined;

  const save = async () => {
    setSaving(true);
    setSaveError("");
    setWrongField(null);
    try {
      await saveHostSource(source?.id ?? null, {
        type: typeId,
        name: name.trim(),
        config,
        authType,
        credentialId: authType === "credential" ? Number(credentialId) : null,
        username: !asksUsername
          ? ""
          : credential && !credential.username
            ? username || defaultUsername
            : username,
        folder,
        placement,
        keepInSync,
        intervalMinutes: interval,
        onGone,
        picks,
      });
      onSaved();
    } catch (error) {
      setSaveError(errorText(error, "hostSources.saveFailed"));
      setSaving(false);
    }
  };

  const fieldFor = (field: SourceField) => (
    <TypeField
      key={field.key}
      field={field}
      value={config[field.key] || field.default}
      saved={savedSecrets.includes(field.key)}
      error={wrongField === field.key ? t("hostSources.checkField") : undefined}
      onChange={(value) => change(field, value)}
    />
  );
  const main = type?.fields.filter((field) => !field.advanced) ?? [];
  const advanced = type?.fields.filter((field) => field.advanced) ?? [];
  const parent = type?.parentLabelKey ? t(type.parentLabelKey) : "";

  const logins = providers.providers
    .filter(
      (option) =>
        (option.available && !NEEDS_SECRET.includes(option.type)) ||
        option.type === authType,
    )
    .map((option) => ({
      value: option.type,
      label: t(option.editorTitleKey ?? option.labelKey, {
        defaultValue: option.type,
      }),
    }));
  const intervals = INTERVALS.includes(interval)
    ? INTERVALS
    : [...INTERVALS, interval].sort((a, b) => a - b);
  const intervalLabel = (minutes: number) =>
    minutes % 60 === 0
      ? t("hostSources.everyHours", { count: minutes / 60 })
      : t("hostSources.everyMinutes", { count: minutes });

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
          disabled={incomplete}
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
      <SectionCard
        title={t("hostSources.source")}
        icon={<ServerIcon />}
        help={{ core: "importExport" }}
      >
        {!source && (
          <SelectField
            label={t("hostSources.type")}
            value={typeId}
            placeholder={t("hostSources.pickType")}
            onChange={(next) => {
              if (next === typeId) return;
              setTypeId(next);
              setConfig({});
              setListing(null);
              setReadError("");
              reads.current++;
              setReading(false);
            }}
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
              value={name}
              error={
                wrongField === "name" ? t("hostSources.checkField") : undefined
              }
              onChange={setName}
            />
            {advanced.length > 0 && (
              <AdvancedBlock>{advanced.map(fieldFor)}</AdvancedBlock>
            )}
          </>
        )}
      </SectionCard>

      {type && (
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
              onClick={() => void read(config)}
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
              {t(source ? "hostSources.readHintSaved" : "hostSources.readHint")}
            </p>
          )}
        </Card>
      )}

      {type && (
        <SectionCard
          title={t("hostSources.newHosts")}
          icon={<FileDirectoryIcon />}
        >
          <SelectField
            label={t("hostSources.login")}
            hint={
              authType === "none" ? t("hostSources.loginNoneHint") : undefined
            }
            value={authType}
            onChange={setAuthType}
            options={logins}
          />
          {authType === "credential" && (
            <SelectField
              label={t("hosts.credential")}
              value={credentialId}
              placeholder={t("hostSources.pickCredential")}
              hint={
                credentials.length === 0
                  ? t("hostSources.noCredentials")
                  : undefined
              }
              onChange={setCredentialId}
              options={credentials.map((credential) => ({
                value: credential.id,
                label: credential.username
                  ? `${credential.name} | ${credential.username}`
                  : credential.name,
              }))}
            />
          )}
          {asksUsername && (
            <TextField
              label={t("hosts.username")}
              value={username}
              placeholder={
                (authType === "credential" && credential?.username) ||
                defaultUsername
              }
              onChange={setUsername}
            />
          )}
          <Field
            label={t("hosts.folder")}
            hint={
              folder
                ? undefined
                : listing?.folder
                  ? t("hostSources.folderHint", { folder: listing.folder })
                  : t("hostSources.folderHintUnread")
            }
          >
            <FolderPathPicker
              value={folder}
              onChange={setFolder}
              folderPaths={folderPaths}
              folderMeta={folderMeta}
            />
          </Field>
          {parent && (
            <SelectField
              label={t("hostSources.placement.label", { parent })}
              value={placement}
              onChange={(value) => setPlacement(value as SourcePlacement)}
              options={(["folder", "group", "parent"] as const).map(
                (value) => ({
                  value,
                  label: t(`hostSources.placement.${value}`, { parent }),
                }),
              )}
            />
          )}
        </SectionCard>
      )}

      {type && (
        <SectionCard title={t("hostSources.sync")} icon={<SyncIcon />}>
          <SwitchRow
            label={t("hostSources.keepInSync")}
            description={t("hostSources.keepInSyncHint")}
            checked={keepInSync}
            onChange={setKeepInSync}
          />
          {keepInSync && (
            <SelectField
              label={t("hostSources.interval")}
              value={String(interval)}
              onChange={(value) => setInterval(Number(value))}
              options={intervals.map((minutes) => ({
                value: String(minutes),
                label: intervalLabel(minutes),
              }))}
            />
          )}
          <SelectField
            label={t("hostSources.gone.label")}
            hint={
              onGone === "delete" ? t("hostSources.gone.deleteHint") : undefined
            }
            value={onGone}
            onChange={(value) => setOnGone(value as SourceOnGone)}
            options={(["keep", "tag", "delete"] as const).map((value) => ({
              value,
              label: t(`hostSources.gone.${value}`),
            }))}
          />
        </SectionCard>
      )}
    </FormPage>
  );
}
