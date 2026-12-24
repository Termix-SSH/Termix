import { asLocalJob } from "@/jobs";
import { useRef, useState, type ChangeEvent } from "react";
import {
  AlertIcon,
  DeviceDesktopIcon,
  FileDirectoryIcon,
  ServerIcon,
  SlidersIcon,
  UploadIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { Button } from "@/components/button";
import { List, ListRow } from "@/components/list";
import { FormFooter, FormRow } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { Input } from "@/components/input";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { Card } from "@/components/card";
import { SelectField, SwitchRow, TextField } from "@/components/form-fields";
import { getErrorMessage } from "@/lib/error-message";
import {
  APP_FORMATS,
  type AppFormat,
  type ImportWarning,
} from "../../../types/app-import.js";
import {
  ImportTooLargeError,
  readImportFiles,
  type AppImportResult,
  type Preview,
  type PreviewHost,
} from "./app-import";

type Files = Array<{ name: string; content: string }>;

/** Imports hosts from another app's files or an SSH config. */
export function AppImportView({
  api,
  initialFormat,
  onClose,
  onImported,
}: {
  api: PluginApiClient;
  /** Set when the menu item is for one app. */
  initialFormat?: AppFormat;
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [format, setFormat] = useState<AppFormat | "auto">(
    initialFormat ?? "auto",
  );
  const [files, setFiles] = useState<Files>([]);
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [defaultUsername, setDefaultUsername] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<AppImportResult | null>(null);

  const body = (extra: Record<string, unknown> = {}) => ({
    files,
    format,
    password: password || undefined,
    defaultUsername,
    overwrite,
    ...extra,
  });

  async function loadPreview(
    next: Files,
    nextFormat = format,
    pass = password,
  ) {
    if (next.length === 0) return;
    setLoading(true);
    setPreview(null);
    setErrors([]);
    setResult(null);
    try {
      const { data } = await api.post<Preview & { needsPassword?: boolean }>(
        "/app-import",
        {
          files: next,
          format: nextFormat,
          password: pass || undefined,
          preview: true,
        },
      );
      if (data.needsPassword) {
        setNeedsPassword(true);
        return;
      }
      setPreview(data);
    } catch (error) {
      toast.error(getErrorMessage(error, t("appImport.readFailed")));
      // Keeps the field up so a wrong password can be typed again.
      if (pass) setNeedsPassword(true);
    } finally {
      setLoading(false);
    }
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files;
    if (!picked || picked.length === 0) return;
    // The list is emptied with the input's value, so it is copied first.
    const chosen = Array.from(picked);
    event.target.value = "";
    let next: Files;
    try {
      next = await readImportFiles(chosen);
    } catch (error) {
      toast.error(
        t(
          error instanceof ImportTooLargeError
            ? "appImport.tooLarge"
            : "appImport.readFailed",
        ),
      );
      return;
    }
    setFiles(next);
    setNeedsPassword(false);
    setPassword("");
    await loadPreview(next, format, "");
  }

  async function runImport() {
    setImporting(true);
    try {
      const { data } = await asLocalJob("jobs.title.hostImport", () =>
        api.post<AppImportResult>("/app-import", body()),
      );
      setErrors(data.errors ?? []);
      setResult(data);
      toast.success(
        t("hosts.importSummary", {
          imported: data.success ?? 0,
          updated: data.updated ?? 0,
          failed: data.failed ?? 0,
        }),
      );
      onImported();
      // Stays open while there is something left to read.
      const left = [data.errors, data.warnings, data.notImported];
      if (!left.some((list) => list?.length)) onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, t("hosts.importHostsFailed")));
    } finally {
      setImporting(false);
    }
  }

  // An SSH config may leave the user out, and so may a bare jump host.
  const missingUser =
    preview && preview.format !== "sshconfig"
      ? preview.hosts.filter(
          (h) => h.connectionType === "ssh" && !h.username && !h.implied,
        ).length
      : 0;
  const added = preview?.hosts.filter((h) => !h.existing).length ?? 0;
  const canImport =
    !!preview &&
    preview.hosts.length > 0 &&
    (missingUser === 0 || defaultUsername.trim() !== "");

  const skipped = result?.notImported ?? preview?.skipped ?? [];
  const warnings = result?.warnings ?? preview?.warnings ?? [];
  const commands = warnings.filter((w) => w.code === "proxyCommand");
  // A Tabby config with a vault reads without it, but with fewer logins.
  const lockedVault = warnings.some(
    (w) => w.code === "vault" && w.name === "Vault",
  );

  const skipText = (entry: Preview["skipped"][number]) =>
    t(`appImport.skip.${entry.code}`, { detail: entry.detail ?? "" });

  const warningText = (warning: ImportWarning) =>
    t(`appImport.warning.${warning.code}`, {
      // Command lines are listed whole below the list.
      detail: warning.code === "proxyCommand" ? "" : (warning.detail ?? ""),
    });

  const hostText = (host: PreviewHost) =>
    [
      `${host.username ? `${host.username}@` : ""}${host.ip}:${host.port}`,
      host.connectionType.toUpperCase(),
      host.folder.join(" / "),
      host.via?.length
        ? t("appImport.via", { hosts: host.via.join(", ") })
        : "",
      host.existing
        ? t("appImport.existing", { name: host.existing })
        : host.implied
          ? t("appImport.jumpHost")
          : "",
      host.hasKey ? t("appImport.withKey") : "",
      host.hasPassword ? t("appImport.withPassword") : "",
    ]
      .filter(Boolean)
      .join(" | ");

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      icon={<UploadIcon className="size-icon" />}
      title={t(
        initialFormat === "sshconfig"
          ? "hosts.importSSHConfig"
          : "appImport.title",
      )}
      footer={
        result ? (
          <FormFooter onSave={onClose} saveLabel={t("common.close")} />
        ) : (
          <FormFooter
            onCancel={onClose}
            onSave={() => void runImport()}
            saving={importing}
            disabled={!canImport}
            saveLabel={
              preview
                ? t("appImport.importCount", { count: added })
                : t("appImport.import")
            }
            cancelLabel={t("hosts.export.cancel")}
          />
        )
      }
    >
      <SectionCard
        title={t("appImport.source")}
        icon={<UploadIcon />}
        help={{ core: "importExport" }}
      >
        <SelectField
          label={t("appImport.app")}
          hint={t(`appImport.hints.${format}`)}
          value={format}
          onChange={(value) => {
            const next = value as AppFormat | "auto";
            setFormat(next);
            void loadPreview(files, next);
          }}
          options={[
            { value: "auto", label: t("appImport.apps.auto") },
            ...APP_FORMATS.map((value) => ({
              value,
              label: t(`appImport.apps.${value}`),
            })),
          ]}
        />
        <FormRow label={t("appImport.files")}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button onClick={() => fileInput.current?.click()}>
              <UploadIcon />
              {t("appImport.pickFiles")}
            </Button>
            <Button onClick={() => folderInput.current?.click()}>
              <FileDirectoryIcon />
              {t("appImport.pickFolder")}
            </Button>
            {files.length > 0 && (
              <span className="min-w-0 truncate text-normal text-fg-dim">
                {files.length === 1
                  ? files[0].name
                  : t("appImport.filesPicked", { count: files.length })}
              </span>
            )}
          </div>
        </FormRow>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => void pick(e)}
        />
        <input
          ref={folderInput}
          type="file"
          className="hidden"
          {...({ webkitdirectory: "" } as object)}
          onChange={(e) => void pick(e)}
        />
        {(needsPassword || lockedVault) && !result && (
          <FormRow
            label={t("appImport.password")}
            htmlFor="app-import-password"
            hint={t("appImport.passwordHint")}
          >
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (password) void loadPreview(files);
              }}
            >
              <Input
                id="app-import-password"
                type="password"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="submit" disabled={!password}>
                {t("appImport.unlock")}
              </Button>
            </form>
          </FormRow>
        )}
      </SectionCard>

      {loading && <LoadingState compact />}

      {preview && !result && (
        <SectionCard title={t("appImport.options")} icon={<SlidersIcon />}>
          {missingUser > 0 && (
            <TextField
              label={t("appImport.defaultUsername")}
              hint={t("appImport.defaultUsernameHint", {
                count: missingUser,
              })}
              value={defaultUsername}
              placeholder="root"
              onChange={setDefaultUsername}
            />
          )}
          <SwitchRow
            label={t("appImport.overwrite")}
            description={t("appImport.overwriteHint")}
            checked={overwrite}
            onChange={setOverwrite}
          />
        </SectionCard>
      )}

      {preview && (
        <Card
          title={t("appImport.found", {
            count: preview.hosts.length,
            app: t(`appImport.apps.${preview.format}`),
          })}
          icon={<ServerIcon />}
          as="section"
          titleAs="h2"
          flush
        >
          <List
            empty={
              <p className="px-3 py-2 text-normal text-fg-dim">
                {t("hosts.importNoHosts")}
              </p>
            }
          >
            {preview.hosts.map((host, index) => (
              <ListRow
                key={`${host.folder.join("/")}/${host.name}/${index}`}
                icon={
                  host.connectionType === "rdp" ||
                  host.connectionType === "vnc" ? (
                    <DeviceDesktopIcon className="size-icon" />
                  ) : (
                    <ServerIcon className="size-icon" />
                  )
                }
                title={host.name}
                meta={hostText(host)}
              />
            ))}
          </List>
        </Card>
      )}

      {warnings.length > 0 && (
        <Card
          title={t("appImport.warnings", { count: warnings.length })}
          icon={<AlertIcon />}
          as="section"
          titleAs="h2"
          flush
        >
          <List endLine={commands.length > 0}>
            {warnings.map((warning, index) => (
              <ListRow
                key={`${warning.name}/${index}`}
                icon={<AlertIcon className="size-icon text-warn" />}
                title={warning.name}
                meta={warningText(warning)}
              />
            ))}
          </List>
          {commands.length > 0 && (
            <pre
              tabIndex={0}
              translate="no"
              className="max-h-side-list min-w-0 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-small text-fg-dim"
            >
              {commands
                .map((w) => `${w.name}\n    ${w.detail ?? ""}`)
                .join("\n")}
            </pre>
          )}
        </Card>
      )}

      {skipped.length > 0 && (
        <Card
          title={t("appImport.notImported", { count: skipped.length })}
          icon={<AlertIcon />}
          as="section"
          titleAs="h2"
          flush
        >
          <List>
            {skipped.map((entry, index) => (
              <ListRow
                key={`${entry.name}/${index}`}
                title={entry.name}
                meta={skipText(entry)}
              />
            ))}
          </List>
        </Card>
      )}

      {errors.length > 0 && (
        <Card
          title={t("appImport.errors", { count: errors.length })}
          icon={<AlertIcon />}
          as="section"
          titleAs="h2"
          flush
        >
          <List>
            {errors.map((error, index) => (
              <ListRow
                key={index}
                icon={<AlertIcon className="size-icon text-error" />}
                title={error}
              />
            ))}
          </List>
        </Card>
      )}
    </InlineView>
  );
}
