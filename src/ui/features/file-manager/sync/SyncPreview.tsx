import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { Alert, AlertDescription } from "@/components/alert";
import { Button, ButtonGroup } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { StatStrip } from "@/components/facts";
import { AlertIcon, CheckIcon, InfoIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { Table, type TableColumn } from "@/components/table";
import { formatBytes } from "@/lib/format";
import { copyBytes, deleteCount, type SyncPlan } from "./plan";

type Kind = "new" | "changed" | "extra" | "skipped";

interface Row {
  path: string;
  size: number | null;
  note: string;
}

function Note({
  warn = false,
  children,
}: {
  warn?: boolean;
  children: ReactNode;
}) {
  return (
    <Alert className="rounded-card">
      {warn ? <AlertIcon className="text-warning" /> : <InfoIcon />}
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

/** Everything a sync will do, before it does it. */
export function SyncPreview({
  plan,
  target,
  deleting,
  held,
  onDeleteAnyway,
  movedOn,
}: {
  plan: SyncPlan;
  /** The folder that changes, with its host. */
  target: string;
  /** Extras go. */
  deleting: boolean;
  /** Why deleting is held back until the person says so. */
  held: "empty" | "most" | null;
  onDeleteAnyway: () => void;
  /** Files changed after an earlier preview. */
  movedOn: boolean;
}) {
  const { t } = useTranslation();
  const rows = useMemo(() => {
    const copies = (replace: boolean): Row[] =>
      plan.copies
        .filter((copy) => copy.replace === replace)
        .map((copy) => ({
          path: copy.to,
          size: copy.size,
          note: copy.targetNewer ? t("sftpTransfer.sync.targetNewer") : "",
        }));
    return {
      new: [
        ...plan.folders.map((path) => ({
          path: `${path}/`,
          size: null,
          note: t("sftpTransfer.sync.newFolder"),
        })),
        ...copies(false),
      ].sort((a, b) => (a.path < b.path ? -1 : 1)),
      changed: copies(true),
      extra: plan.extras.map((item) => ({
        path: item.folder ? `${item.path}/` : item.path,
        size: item.size,
        note: item.folder
          ? t("sftpTransfer.sync.folderWith", { count: item.files })
          : "",
      })),
      skipped: plan.skipped.map((item) => ({
        path: item.path,
        size: null,
        note: t(`sftpTransfer.sync.reason.${item.reason}`),
      })),
    } satisfies Record<Kind, Row[]>;
  }, [plan, t]);

  const kinds: Kind[] = ["new", "changed", "extra", "skipped"];
  const [picked, setPicked] = useState<Kind | null>(null);
  const kind = picked ?? kinds.find((item) => rows[item].length > 0) ?? "new";
  const label = (item: Kind) =>
    t(
      item === "extra" && deleting
        ? "sftpTransfer.sync.deleted"
        : `sftpTransfer.sync.${item}`,
    );
  const newer = plan.copies.filter((copy) => copy.targetNewer).length;
  const extras = deleteCount(plan);

  const columns: TableColumn<Row>[] = [
    {
      id: "path",
      header: t("sftpTransfer.sync.column.path"),
      cell: (row) => row.path,
      sortValue: (row) => row.path,
      width: 420,
      mono: true,
    },
    {
      id: "size",
      header: t("sftpTransfer.sync.column.size"),
      cell: (row) => (row.size === null ? "" : formatBytes(row.size)),
      sortValue: (row) => row.size,
      width: 100,
      align: "end",
    },
    {
      id: "note",
      header: t("sftpTransfer.sync.column.note"),
      cell: (row) => row.note,
      sortValue: (row) => row.note,
      dim: true,
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 p-3">
        {movedOn && <Note>{t("sftpTransfer.sync.movedOn")}</Note>}
        {held && (
          <Note warn>
            <span>
              {held === "empty"
                ? t("sftpTransfer.sync.emptySource")
                : t("sftpTransfer.sync.mostGone", { count: extras })}
            </span>
            <Button variant="danger" onClick={onDeleteAnyway}>
              {t("sftpTransfer.sync.deleteAnyway")}
            </Button>
          </Note>
        )}
        {newer > 0 && (
          <Note warn>
            {t("sftpTransfer.sync.newerWarning", { count: newer })}
          </Note>
        )}
        {plan.shiftMs !== 0 && (
          <Note>
            {t("sftpTransfer.sync.shift", {
              hours: Math.abs(plan.shiftMs) / 3_600_000,
            })}
          </Note>
        )}
        <StatStrip
          stats={[
            { label: t("sftpTransfer.sync.target"), value: target },
            {
              label: t("sftpTransfer.sync.copying"),
              value: t("sftpTransfer.sync.copyValue", {
                count: plan.copies.length,
                size: formatBytes(copyBytes(plan)),
              }),
            },
            {
              label: t(
                deleting
                  ? "sftpTransfer.sync.deleted"
                  : "sftpTransfer.sync.extra",
              ),
              value: extras,
              tone: deleting && extras > 0 ? "text-error" : undefined,
            },
            { label: t("sftpTransfer.sync.same"), value: plan.same },
          ]}
        />
        <ButtonGroup<Kind>
          label={t("sftpTransfer.sync.filter")}
          value={kind}
          onChange={setPicked}
          className="self-start"
          items={kinds.map((item) => ({
            value: item,
            label: `${label(item)} ${rows[item].length}`,
          }))}
        />
      </div>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        <Table
          key={kind}
          label={label(kind)}
          columns={columns}
          rows={rows[kind]}
          rowKey={(row) => row.path}
          state={
            rows[kind].length === 0 ? (
              <EmptyState
                icon={CheckIcon}
                title={
                  plan.copies.length || plan.folders.length || extras
                    ? t("sftpTransfer.sync.noRows")
                    : t("sftpTransfer.sync.nothing")
                }
              />
            ) : undefined
          }
        />
      </Pane>
    </div>
  );
}
