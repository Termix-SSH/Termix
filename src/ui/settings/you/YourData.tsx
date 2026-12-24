import "@/i18n/parts/own-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { DownloadIcon, UploadIcon } from "@/components/icons";
import { getDatabaseTransferUrl } from "@/lib/database-transfer-url";
import { isElectron } from "@/lib/electron";
import { Block, SettingRow } from "../parts";

function transferUrl(kind: "export" | "import"): string {
  return getDatabaseTransferUrl(kind, {
    electron: isElectron(),
    configuredServerUrl: null,
    location: window.location,
  });
}

/** Download everything you own as a file, or bring a file back in. */
export function YourData() {
  const { t } = useTranslation();
  const [busy, setBusy] = React.useState<"export" | "import" | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const exportData = async () => {
    setBusy("export");
    try {
      const response = await fetch(transferUrl("export"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: "{}",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        toast.error(body.error || t("settings.account.exportFailed"));
        return;
      }
      const blob = await response.blob();
      const name =
        response.headers
          .get("content-disposition")
          ?.match(/filename="([^"]+)"/)?.[1] || "termix-export.sqlite";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(t("settings.account.exported"));
    } catch {
      toast.error(t("settings.account.exportFailed"));
    } finally {
      setBusy(null);
    }
  };

  const importData = async (file: File) => {
    setBusy("import");
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(transferUrl("import"), {
        method: "POST",
        credentials: "include",
        body: form,
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.success) {
        const s = result.summary ?? {};
        toast.success(
          t("settings.account.imported", {
            total:
              (s.sshHostsImported || 0) +
              (s.sshCredentialsImported || 0) +
              (s.pluginItemsImported || 0) +
              (s.settingsImported || 0),
            skipped: s.skippedItems || 0,
          }),
        );
        window.setTimeout(() => window.location.reload(), 1500);
      } else {
        toast.error(
          t("settings.account.importFailed", {
            error:
              result.summary?.errors?.join(", ") ||
              result.error ||
              t("common.unknown"),
          }),
        );
      }
    } catch {
      toast.error(
        t("settings.account.importFailed", { error: t("common.unknown") }),
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Block title={t("settings.account.yourData")}>
      <SettingRow
        id="account.yourData"
        label={t("settings.account.exportImport")}
        hint={t("settings.account.yourDataHint")}
      >
        <div className="flex flex-wrap gap-2">
          <Button disabled={!!busy} onClick={() => void exportData()}>
            <DownloadIcon />
            {busy === "export"
              ? t("settings.account.exporting")
              : t("settings.account.export")}
          </Button>
          <Button disabled={!!busy} onClick={() => fileRef.current?.click()}>
            <UploadIcon />
            {busy === "import"
              ? t("settings.account.importing")
              : t("settings.account.import")}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".sqlite,.db"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importData(file);
            }}
          />
        </div>
      </SettingRow>
    </Block>
  );
}
