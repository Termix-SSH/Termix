import "@/i18n/parts/known-hosts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  exportKnownHostsFile,
  forgetKnownHosts,
  getKnownHosts,
  previewKnownHosts,
} from "@/api/known-hosts-api";
import { Button, IconButton } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  CopyIcon,
  DownloadIcon,
  KebabHorizontalIcon,
  KeyIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { SubPage } from "@/components/sub-page";
import { useConfirm } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyToClipboard } from "@/lib/clipboard";
import { shortDate } from "@/lib/format";
import { saveFile } from "@/lib/save-file";
import type { KnownHostImportPreview, KnownHostRow } from "@/types/known-hosts";
import { KnownHostsImport } from "./KnownHostsImport";
import {
  addressOf,
  changedSortValue,
  filterKnownHosts,
  MAX_FILE_BYTES,
  type KnownHostsFilter,
} from "./known-hosts-view";

/** The server keys saved on hosts, opened over the Credentials list. */
export function KnownHostsPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mobile = useIsMobile();
  const fileInput = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<KnownHostRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<KnownHostsFilter>("all");
  const [selected, setSelected] = useState(new Set<string>());
  const [importing, setImporting] = useState<{
    content: string;
    preview: KnownHostImportPreview;
  } | null>(null);

  const reload = useCallback(async () => {
    try {
      setRows(await getKnownHosts());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const keyTypes = useMemo(
    () => [...new Set(rows.map((row) => row.keyType))].sort(),
    [rows],
  );
  const shown = useMemo(
    () => filterKnownHosts(rows, query, filter),
    [rows, query, filter],
  );
  const chosen = shown.filter(
    (row) => row.canForget && selected.has(String(row.hostId)),
  );
  const missing = rows.filter((row) => !row.exportable).length;

  const forget = async (items: KnownHostRow[]) => {
    const ok = await confirm({
      title:
        items.length === 1
          ? t("knownHosts.forgetOne", { name: items[0].name })
          : t("knownHosts.forgetMany", { count: items.length }),
      description: t("knownHosts.forgetDescription"),
      confirmLabel: t("knownHosts.forget"),
    });
    if (!ok) return;
    try {
      const result = await forgetKnownHosts(items.map((item) => item.hostId));
      if (result.forgotten.length) {
        toast.success(
          t("knownHosts.forgotten", { count: result.forgotten.length }),
        );
      }
      if (result.refused.length) {
        toast.error(t("knownHosts.refused", { count: result.refused.length }));
      }
      setSelected(new Set());
    } catch {
      toast.error(t("knownHosts.forgetFailed"));
    }
    await reload();
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast.error(t("knownHosts.fileTooBig"));
      return;
    }
    try {
      const content = await file.text();
      if (!content.trim()) {
        toast.error(t("knownHosts.fileEmpty"));
        return;
      }
      setImporting({ content, preview: await previewKnownHosts(content) });
    } catch {
      toast.error(t("knownHosts.readFailed"));
    }
  };

  const exportFile = async () => {
    try {
      const { content, missing } = await exportKnownHostsFile();
      if (!content) {
        toast.error(t("knownHosts.nothingToExport"));
        return;
      }
      saveFile("known_hosts", new Blob([content], { type: "text/plain" }));
      if (missing) {
        toast.warning(t("knownHosts.exportMissing", { count: missing }));
      }
    } catch {
      toast.error(t("knownHosts.exportFailed"));
    }
  };

  const actionsFor = (row: KnownHostRow): RowAction[] => [
    {
      id: "copy",
      label: t("knownHosts.copyFingerprint"),
      icon: <CopyIcon />,
      onSelect: () => void copyToClipboard(row.fingerprint),
    },
    ...(row.canForget
      ? [
          {
            id: "forget",
            label: t("knownHosts.forget"),
            icon: <TrashIcon />,
            danger: true,
            separator: true,
            onSelect: () => void forget([row]),
          },
        ]
      : []),
  ];

  const unknown = t("knownHosts.unknown");
  const changedText = (row: KnownHostRow) =>
    row.changedAt
      ? shortDate(row.changedAt)
      : row.changedCount > 0
        ? t("knownHosts.dateUnknown")
        : t("knownHosts.never");

  const fingerprint = (row: KnownHostRow) => (
    <span className="min-w-0 truncate">
      <span className="font-mono">{row.fingerprint}</span>
      {!row.exportable && (
        <span className="text-fg-dim"> {t("knownHosts.notExportable")}</span>
      )}
    </span>
  );

  const columns: TableColumn<KnownHostRow>[] = [
    {
      id: "host",
      header: t("knownHosts.host"),
      width: 160,
      sortValue: (row) => row.name.toLocaleLowerCase(),
      cell: (row) => row.name,
    },
    {
      id: "address",
      header: t("knownHosts.address"),
      width: 180,
      mono: true,
      sortValue: addressOf,
      cell: addressOf,
    },
    {
      id: "type",
      header: t("knownHosts.keyType"),
      width: 150,
      sortValue: (row) => row.keyType,
      cell: (row) => row.keyType,
    },
    {
      id: "fingerprint",
      header: t("knownHosts.fingerprint"),
      width: 300,
      title: (row) => row.fingerprint,
      cell: fingerprint,
    },
    {
      id: "first",
      header: t("knownHosts.firstTrusted"),
      width: 130,
      sortValue: (row) => row.firstSeen,
      cell: (row) => (row.firstSeen ? shortDate(row.firstSeen) : unknown),
    },
    {
      id: "changed",
      header: t("knownHosts.lastChanged"),
      width: 130,
      sortValue: changedSortValue,
      cell: changedText,
    },
    {
      id: "by",
      header: t("knownHosts.trustedBy"),
      sortValue: (row) => row.trustedBy,
      cell: (row) => row.trustedBy ?? unknown,
    },
  ];
  const phoneColumns: TableColumn<KnownHostRow>[] = [
    {
      id: "host",
      header: t("knownHosts.host"),
      sortValue: (row) => row.name.toLocaleLowerCase(),
      cell: (row) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate">{`${row.name} | ${addressOf(row)}`}</span>
          <span className="truncate text-small text-fg-dim">
            {fingerprint(row)}
          </span>
        </div>
      ),
    },
  ];

  if (importing) {
    return (
      <KnownHostsImport
        content={importing.content}
        preview={importing.preview}
        onClose={(imported) => {
          setImporting(null);
          if (imported) void reload();
        }}
      />
    );
  }

  const pickFile = () => fileInput.current?.click();

  return (
    <SubPage
      onBack={onBack}
      title={t("credentials.knownHosts")}
      scroll={false}
      actions={
        <>
          {chosen.length > 0 && (
            <Button variant="destructive" onClick={() => void forget(chosen)}>
              {t("knownHosts.forgetSelected", { count: chosen.length })}
            </Button>
          )}
          {mobile ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label={t("knownHosts.more")}>
                  <KebabHorizontalIcon />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={pickFile}>
                  <UploadIcon />
                  {t("knownHosts.import")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportFile()}>
                  <DownloadIcon />
                  {t("knownHosts.export")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <>
              <Button onClick={pickFile}>{t("knownHosts.import")}</Button>
              <Button onClick={() => void exportFile()}>
                {t("knownHosts.export")}
              </Button>
            </>
          )}
        </>
      }
      toolbar={
        <>
          <SearchBox value={query} onChange={setQuery} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>
                {filter === "all"
                  ? t("knownHosts.filterAll")
                  : filter === "changed"
                    ? t("knownHosts.filterChanged")
                    : filter}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuRadioGroup value={filter} onValueChange={setFilter}>
                <DropdownMenuRadioItem value="all">
                  {t("knownHosts.filterAll")}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="changed">
                  {t("knownHosts.filterChanged")}
                </DropdownMenuRadioItem>
                {keyTypes.map((type) => (
                  <DropdownMenuRadioItem key={type} value={type}>
                    {type}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {missing > 0 && !mobile && (
            <span className="min-w-0 truncate text-small text-fg-dim">
              {t("knownHosts.exportMissing", { count: missing })}
            </span>
          )}
        </>
      }
    >
      <input
        ref={fileInput}
        type="file"
        className="hidden"
        data-testid="known-hosts-file"
        onChange={(event) => {
          void readFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <Table
        columns={mobile ? phoneColumns : columns}
        rows={shown}
        tall={mobile}
        rowKey={(row) => String(row.hostId)}
        label={t("credentials.knownHosts")}
        selected={selected}
        onSelectedChange={setSelected}
        rowActions={actionsFor}
        state={
          loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={KeyIcon}
              title={t(
                failed
                  ? "knownHosts.loadFailed"
                  : rows.length
                    ? "knownHosts.noMatch"
                    : "knownHosts.none",
              )}
              hint={
                failed || rows.length ? undefined : t("knownHosts.noneHint")
              }
            />
          )
        }
      />
    </SubPage>
  );
}
