import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  restoreOldPlugin,
  uploadOldPluginsFile,
  type AfterUpdateView,
  type OldPluginEntry,
} from "@/api/plugins-after-update-api";
import { Button } from "@/components/button";
import { UploadIcon } from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { anyErrorMessage } from "@/lib/error-message";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Notice, RowButton } from "./plugin-list";

type Group = OldPluginEntry["status"] | "builtIn";

/** What needs you comes first. */
const GROUPS: Group[] = [
  "failed",
  "waiting",
  "back",
  "off",
  "retired",
  "builtIn",
];

const HINTS: Partial<Record<Group, string>> = {
  failed: "failedHint",
  off: "offHint",
  retired: "retiredHint",
  builtIn: "builtInHint",
};

interface Row {
  id: string;
  name: string;
  group: Group;
  /** Missing on a plugin that is now part of Termix. */
  entry?: OldPluginEntry;
}

/** What became of the plugins an older Termix shipped. */
export function AfterUpdateSection({
  views,
  tools,
  view,
  onChanged,
}: {
  views?: React.ReactNode;
  tools?: React.ReactNode;
  view: AfterUpdateView | null;
  onChanged: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const restore = async (entry: OldPluginEntry) => {
    setBusy(entry.id);
    try {
      const result = await restoreOldPlugin(entry.id);
      if (result?.status === "back") {
        toast.success(
          t("plugins.manager.afterUpdate.isBack", { name: entry.name }),
        );
      } else if (result) {
        toast.error(
          t("plugins.manager.afterUpdate.restoreFailed", {
            name: entry.name,
            error: result.error ?? "",
          }),
        );
      }
    } catch (error) {
      toast.error(
        t("plugins.manager.afterUpdate.restoreFailed", {
          name: entry.name,
          error: anyErrorMessage(error),
        }),
      );
    } finally {
      setBusy(null);
      await onChanged();
    }
  };

  const upload = async (file: File) => {
    setBusy("file");
    try {
      const count = await uploadOldPluginsFile(file);
      toast.success(t("plugins.manager.afterUpdate.fileTaken", { count }));
    } catch (error) {
      toast.error(
        t("plugins.manager.afterUpdate.fileFailed", {
          error: anyErrorMessage(error),
        }),
      );
    } finally {
      setBusy(null);
      await onChanged();
    }
  };

  const title = (group: Group) => t(`plugins.manager.afterUpdate.${group}`);

  const action = ({ entry }: Row) => {
    if (!entry || entry.status === "back" || entry.status === "retired")
      return null;
    const label =
      entry.status === "off"
        ? t("plugins.manager.afterUpdate.turnOn")
        : t("plugins.manager.afterUpdate.retry");
    return (
      <RowButton disabled={busy !== null} onClick={() => void restore(entry)}>
        {busy === entry.id ? t("plugins.manager.afterUpdate.working") : label}
      </RowButton>
    );
  };

  const result = ({ entry }: Row): string => {
    if (entry?.status === "failed") return entry.error ?? "";
    if (entry?.status === "waiting")
      return entry.nextTryAt
        ? t("plugins.manager.afterUpdate.nextTry", {
            time: formatTime(entry.nextTryAt),
          })
        : t("plugins.manager.afterUpdate.downloading");
    if (entry?.status === "back" && entry.version)
      return t("plugins.manager.afterUpdate.version", {
        version: entry.version,
      });
    return "";
  };

  const rows: Row[] = [
    ...(view?.plugins ?? []).map((entry) => ({
      id: entry.id,
      name: entry.name,
      group: entry.status,
      entry,
    })),
    ...(view?.builtIn ?? []).map((feature) => ({
      ...feature,
      group: "builtIn" as const,
    })),
  ];
  const needsFile =
    !!view?.offlineFile ||
    rows.some((row) => row.group === "failed" || row.group === "waiting");

  const columns: TableColumn<Row>[] = [
    {
      id: "name",
      header: t("plugins.manager.table.name"),
      width: 200,
      title: (row) => row.name,
      cell: (row) =>
        mobile ? (
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate">{row.name}</div>
              <div className="truncate text-small text-fg-dim">
                {result(row)}
              </div>
            </div>
            {action(row)}
          </div>
        ) : (
          row.name
        ),
    },
    {
      id: "result",
      header: t("plugins.manager.table.status"),
      fill: true,
      minWidth: 200,
      title: result,
      cell: (row) => (
        <span
          className={cn(row.group === "failed" ? "text-error" : "text-fg-dim")}
        >
          {result(row)}
        </span>
      ),
    },
    { id: "action", header: "", width: 96, align: "end", cell: action },
  ];

  return (
    <TableLayout
      actions={
        <>
          {views}
          <input
            ref={fileInput}
            type="file"
            accept=".tar,application/x-tar"
            className="hidden"
            aria-label={t("plugins.manager.afterUpdate.pickFile")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
          <Button
            disabled={busy !== null || !view}
            title={t("plugins.manager.afterUpdate.fileHint")}
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon />
            {busy === "file"
              ? t("plugins.manager.afterUpdate.working")
              : t("plugins.manager.afterUpdate.fileTitle")}
          </Button>
        </>
      }
      end={tools}
    >
      <Notice tone="info">
        {t("plugins.manager.afterUpdate.retirementIntro")}
      </Notice>
      {needsFile && (
        <Notice tone="info">
          {view?.offlineFile
            ? t("plugins.manager.afterUpdate.fileUsing", {
                name: view.offlineFile,
              })
            : t("plugins.manager.afterUpdate.fileHint")}
        </Notice>
      )}
      {rows
        .filter((row) => row.group === "failed" && row.entry?.error)
        .slice(0, mobile ? 3 : 0)
        .map((row) => (
          <Notice key={row.id} tone="error">
            {row.name}: {row.entry!.error}
          </Notice>
        ))}
      <Table
        columns={mobile ? columns.slice(0, 1) : columns}
        rows={rows}
        rowKey={(row) => row.id}
        label={t("plugins.manager.afterUpdate.title")}
        tall={mobile}
        groupBy={(row) => title(row.group)}
        groupOrder={GROUPS.map(title)}
        groupHint={(name) => {
          const group = GROUPS.find((key) => title(key) === name);
          const hint = group && HINTS[group];
          return hint && t(`plugins.manager.afterUpdate.${hint}`);
        }}
        state={view ? undefined : <LoadingState />}
      />
    </TableLayout>
  );
}
