import { asLocalJob } from "@/jobs";
import { useRef, useState, type ChangeEvent } from "react";
import { DownloadIcon, UploadIcon } from "@/components/icons";
import { toast } from "sonner";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { Button } from "@/components/button";
import { InlineView } from "@/components/surface/surface-scope";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { FormRow } from "@/components/form-row";
import { MAX_IMPORT_HOSTS } from "../../../types/app-import.js";
import { apiErrorMessage } from "@/lib/error-message";
import { importSummary } from "./app-import";
import { SAMPLE_HOSTS, downloadJson } from "./sample";

const SHOWN_ERRORS = 3;

interface ImportResult {
  success?: number;
  updated?: number;
  skipped?: number;
  failed?: number;
  errors?: string[];
}

/**
 * Imports a Termix JSON file. A file picker only opens from a click inside
 * the plugin's own view, so this view holds it.
 */
export function FileImportView({
  api,
  onClose,
  onImported,
}: {
  api: PluginApiClient;
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [overwrite, setOverwrite] = useState(false);

  const done = (data: ImportResult) => {
    const summary = importSummary(t, data);
    if (data.failed) {
      // Say why the hosts failed, not only how many.
      const errors = Array.isArray(data.errors) ? data.errors : [];
      const lines = errors.slice(0, SHOWN_ERRORS);
      if (errors.length > SHOWN_ERRORS) {
        lines.push(
          t("fileImport.moreErrors", { count: errors.length - SHOWN_ERRORS }),
        );
      }
      const description = lines.join("; ") || undefined;
      const nothingSaved = !data.success && !data.updated;
      (nothingSaved ? toast.error : toast.warning)(summary, { description });
    } else {
      toast.success(summary);
    }
    onImported();
    onClose();
  };

  async function importJson(text: string) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      toast.error(t("fileImport.notJson"));
      return;
    }
    const hosts = Array.isArray(parsed) ? parsed : (parsed?.hosts ?? []);
    const credentials =
      !Array.isArray(parsed) && Array.isArray(parsed?.credentials)
        ? parsed.credentials
        : undefined;
    if (!Array.isArray(hosts) || hosts.length === 0) {
      toast.error(t("hosts.importNoHosts"));
      return;
    }
    if (hosts.length > MAX_IMPORT_HOSTS) {
      toast.error(t("hosts.importTooMany", { max: MAX_IMPORT_HOSTS }));
      return;
    }
    const normalized = hosts.map((h: Record<string, unknown>) => ({
      ...h,
      port: h.port ?? h.sshPort ?? 22,
      enableSsh: h.enableSsh ?? h.connectionType === "ssh",
    }));
    const { data } = await asLocalJob("jobs.title.hostImport", () =>
      api.post<ImportResult>("/bulk-import", {
        hosts: normalized,
        overwrite,
        credentials,
      }),
    );
    done(data);
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await importJson(await file.text());
    } catch (error) {
      toast.error(apiErrorMessage(error, t("hosts.importHostsFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      icon={<UploadIcon className="size-icon" />}
      title={t("hosts.importTermix")}
    >
      <SectionCard
        title={t("fileImport.file")}
        icon={<UploadIcon />}
        help={{ core: "importExport" }}
      >
        <FormRow
          label={t("fileImport.file")}
          hint={t("fileImport.jsonLimitHint", { max: MAX_IMPORT_HOSTS })}
        >
          <div>
            <Button
              variant="primary"
              busy={busy}
              onClick={() => input.current?.click()}
            >
              <UploadIcon />
              {busy ? t("fileImport.importing") : t("fileImport.pick")}
            </Button>
          </div>
        </FormRow>
        <SettingRow
          label={t("fileImport.replace")}
          description={t("fileImport.replaceHint")}
        >
          <FakeSwitch checked={overwrite} onChange={setOverwrite} />
        </SettingRow>
        <FormRow
          label={t("fileImport.sample")}
          hint={t("fileImport.sampleHint")}
        >
          <div>
            <Button
              onClick={() =>
                downloadJson("termix-hosts-sample.json", SAMPLE_HOSTS)
              }
            >
              <DownloadIcon />
              {t("hosts.downloadSample")}
            </Button>
          </div>
        </FormRow>
        <input
          ref={input}
          type="file"
          accept=".json"
          className="hidden"
          onChange={(e) => void pick(e)}
        />
      </SectionCard>
    </InlineView>
  );
}
