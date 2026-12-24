import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { importKnownHosts } from "@/api/known-hosts-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { KeyIcon } from "@/components/icons";
import { SubPage } from "@/components/sub-page";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import type {
  KnownHostImportPreview,
  KnownHostImportRow,
} from "@/types/known-hosts";
import { addressOf } from "./known-hosts-view";

/** What a known_hosts file would change, before anything is saved. */
export function KnownHostsImport({
  content,
  preview,
  onClose,
}: {
  content: string;
  preview: KnownHostImportPreview;
  onClose: (imported: boolean) => void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const [replace, setReplace] = useState(new Set<number>());
  const [busy, setBusy] = useState(false);

  const count = (status: KnownHostImportRow["status"]) =>
    preview.rows.filter((row) => row.status === status).length;
  const toSave =
    preview.rows.filter((row) => row.status === "new" && row.canImport).length +
    replace.size;

  const apply = async () => {
    setBusy(true);
    try {
      const result = await importKnownHosts(content, [...replace]);
      toast.success(
        t("knownHosts.imported", {
          added: result.added,
          replaced: result.replaced,
        }),
      );
      onClose(true);
    } catch {
      toast.error(t("knownHosts.importFailed"));
      setBusy(false);
    }
  };

  const tick = (hostId: number, on: boolean) =>
    setReplace((current) => {
      const next = new Set(current);
      if (on) next.add(hostId);
      else next.delete(hostId);
      return next;
    });

  const result = (row: KnownHostImportRow) => {
    if (row.status === "same") return t("knownHosts.statusSame");
    if (!row.canImport) return t("knownHosts.statusNoAccess");
    if (row.status === "new") return t("knownHosts.statusNew");
    return (
      <label className="flex min-w-0 items-center gap-2">
        <Checkbox
          aria-label={t("knownHosts.replaceFor", { name: row.name })}
          checked={replace.has(row.hostId)}
          onCheckedChange={(on) => tick(row.hostId, on === true)}
        />
        <span className="truncate text-warn">
          {t("knownHosts.statusConflict")}
        </span>
      </label>
    );
  };

  const host: TableColumn<KnownHostImportRow> = {
    id: "host",
    header: t("knownHosts.host"),
    width: 240,
    sortValue: (row) => row.name.toLocaleLowerCase(),
    cell: (row) => `${row.name} | ${addressOf(row)}`,
  };
  const status: TableColumn<KnownHostImportRow> = {
    id: "status",
    header: t("knownHosts.result"),
    width: 200,
    sortValue: (row) => row.status,
    cell: result,
  };
  const columns: TableColumn<KnownHostImportRow>[] = mobile
    ? [
        {
          ...host,
          width: undefined,
          cell: (row) => (
            <div className="flex min-w-0 flex-col">
              <span className="truncate">{row.name}</span>
              <span className="truncate font-mono text-small text-fg-dim">
                {row.fingerprint}
              </span>
            </div>
          ),
        },
        { ...status, width: 160 },
      ]
    : [
        host,
        status,
        {
          id: "type",
          header: t("knownHosts.keyType"),
          width: 140,
          cell: (row) => row.keyType,
        },
        {
          id: "file",
          header: t("knownHosts.inFile"),
          width: 300,
          mono: true,
          cell: (row) => row.fingerprint,
        },
        {
          id: "saved",
          header: t("knownHosts.saved"),
          mono: true,
          cell: (row) => row.storedFingerprint ?? "",
        },
      ];

  const notes = [
    preview.revokedHosts.length > 0 && (
      <span key="revoked" className="text-error">
        {t("knownHosts.revokedHosts", {
          names: preview.revokedHosts.join(", "),
        })}
      </span>
    ),
    preview.unmatched > 0 && (
      <span key="unmatched">
        {t("knownHosts.unmatched", { count: preview.unmatched })}
      </span>
    ),
    preview.truncated && (
      <span key="truncated" className="text-warn">
        {t("knownHosts.truncated")}
      </span>
    ),
    ...preview.skipped.map((item) => (
      <span key={`${item.line}-${item.reason}`}>
        {t("knownHosts.skippedLine", {
          line: item.line,
          reason: t(`knownHosts.skip.${item.reason}`),
        })}
      </span>
    )),
  ].filter(Boolean);

  return (
    <SubPage
      onBack={() => onClose(false)}
      title={t("knownHosts.importTitle")}
      status={
        mobile
          ? undefined
          : t("knownHosts.importSummary", {
              added: count("new"),
              same: count("same"),
              conflicts: count("conflict"),
            })
      }
      scroll={false}
      actions={
        <Button
          variant="primary"
          busy={busy}
          disabled={toSave === 0}
          onClick={() => void apply()}
        >
          {t("knownHosts.importCount", { count: toSave })}
        </Button>
      }
      footer={
        notes.length > 0 && (
          <div className="flex max-h-form-label min-w-0 flex-1 flex-col gap-1 overflow-auto text-small text-fg-dim">
            {notes}
          </div>
        )
      }
    >
      <Table
        columns={columns}
        rows={preview.rows}
        tall={mobile}
        rowKey={(row) => String(row.hostId)}
        label={t("knownHosts.importTitle")}
        state={
          <EmptyState icon={KeyIcon} title={t("knownHosts.importNoMatch")} />
        }
      />
    </SubPage>
  );
}
