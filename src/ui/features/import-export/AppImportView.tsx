import { asLocalJob } from "@/jobs";
import { useRef, useState, type ChangeEvent } from "react";
import { FileDirectoryIcon, SlidersIcon, UploadIcon } from "@/components/icons";
import { toast } from "sonner";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { Button } from "@/components/button";
import { FormFooter, FormRow } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { Input } from "@/components/input";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { SelectField, SwitchRow, TextField } from "@/components/form-fields";
import { getErrorMessage } from "@/lib/error-message";
import {
  APP_FORMATS,
  type AppFormat,
  type ImportWarning,
} from "../../../types/app-import.js";
import {
  ImportTooLargeError,
  importSummary,
  readImportFiles,
  type AppImportResult,
  type Preview,
} from "./app-import";
import {
  ImportErrorsCard,
  NotImportedCard,
  PreviewCard,
  WarningsCard,
} from "./app-import-report";

type Files = Array<{ name: string; content: string }>;

/** Tabby and Nexterm read without their key, but with fewer logins. */
const hasLockedVault = (warnings: ImportWarning[]) =>
  warnings.some(
    (w) => w.code === "secretKey" || (w.code === "vault" && w.name === "Vault"),
  );

function FileButtons({
  files,
  onPickFiles,
  onPickFolder,
}: {
  files: Files;
  onPickFiles: () => void;
  onPickFolder: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button onClick={onPickFiles}>
        <UploadIcon />
        {t("appImport.pickFiles")}
      </Button>
      <Button onClick={onPickFolder}>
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
  );
}

/** The master password or key that opens what the file has locked. */
function PasswordRow({
  password,
  onChange,
  onUnlock,
}: {
  password: string;
  onChange: (value: string) => void;
  onUnlock: () => void;
}) {
  const { t } = useTranslation();
  return (
    <FormRow
      label={t("appImport.password")}
      htmlFor="app-import-password"
      hint={t("appImport.passwordHint")}
    >
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (password) onUnlock();
        }}
      >
        <Input
          id="app-import-password"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button type="submit" disabled={!password}>
          {t("appImport.unlock")}
        </Button>
      </form>
    </FormRow>
  );
}

function OptionsCard({
  missingUser,
  defaultUsername,
  onDefaultUsername,
  overwrite,
  onOverwrite,
}: {
  /** SSH hosts the file named no user for. */
  missingUser: number;
  defaultUsername: string;
  onDefaultUsername: (value: string) => void;
  overwrite: boolean;
  onOverwrite: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard title={t("appImport.options")} icon={<SlidersIcon />}>
      {missingUser > 0 && (
        <TextField
          label={t("appImport.defaultUsername")}
          hint={t("appImport.defaultUsernameHint", { count: missingUser })}
          value={defaultUsername}
          placeholder="root"
          onChange={onDefaultUsername}
        />
      )}
      <SwitchRow
        label={t("appImport.overwrite")}
        description={t("appImport.overwriteHint")}
        checked={overwrite}
        onChange={onOverwrite}
      />
    </SectionCard>
  );
}

/** Imports hosts from another app's files or an SSH config. */
export function AppImportView({
  api,
  onClose,
  onImported,
}: {
  api: PluginApiClient;
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  // Only the newest preview asked for is shown.
  const asked = useRef(0);
  const [format, setFormat] = useState<AppFormat | "auto">("auto");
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
    const request = ++asked.current;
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
      if (request !== asked.current) return;
      if (data.needsPassword) {
        setNeedsPassword(true);
        return;
      }
      setPreview(data);
    } catch (error) {
      if (request !== asked.current) return;
      toast.error(getErrorMessage(error, t("appImport.readFailed")));
      // Keeps the field up so a wrong password can be typed again.
      if (pass) setNeedsPassword(true);
    } finally {
      if (request === asked.current) setLoading(false);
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
      const nothingSaved = data.failed && !data.success && !data.updated;
      (nothingSaved ? toast.error : toast.success)(importSummary(t, data));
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

  const warnings = result?.warnings ?? preview?.warnings ?? [];
  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      icon={<UploadIcon className="size-icon" />}
      title={t("appImport.title")}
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
          <FileButtons
            files={files}
            onPickFiles={() => fileInput.current?.click()}
            onPickFolder={() => folderInput.current?.click()}
          />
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
        {(needsPassword || hasLockedVault(warnings)) && !result && (
          <PasswordRow
            password={password}
            onChange={setPassword}
            onUnlock={() => void loadPreview(files)}
          />
        )}
      </SectionCard>

      {loading && <LoadingState compact />}

      {preview && !result && (
        <OptionsCard
          missingUser={missingUser}
          defaultUsername={defaultUsername}
          onDefaultUsername={setDefaultUsername}
          overwrite={overwrite}
          onOverwrite={setOverwrite}
        />
      )}

      {preview && <PreviewCard preview={preview} />}
      <WarningsCard warnings={warnings} />
      <NotImportedCard
        entries={result?.notImported ?? preview?.skipped ?? []}
      />
      <ImportErrorsCard errors={errors} />
    </InlineView>
  );
}
