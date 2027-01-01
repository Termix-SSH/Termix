import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine } from "@/components/form-row";
import { AlertIcon, DownloadIcon, PackageIcon } from "@/components/icons";
import { Label } from "@/components/label";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-hooks";
import { askCareful } from "@/components/surface/careful-confirm";
import { InlineView } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { apiErrorMessage } from "@/lib/error-message";
import type {
  UpdatePackage,
  UpkeepCheck,
} from "../../../../types/host-metrics/upkeep.js";
import { needsPassword, problemText } from "./problem-text";
import { SudoPasswordRow } from "./SudoPasswordRow";
import {
  withPassword,
  type TypedPasswords,
  type UpkeepApi,
} from "./upkeep-api";
import { useChecks } from "./use-checks";

export interface NamedHost {
  id: number;
  name: string;
}

interface Row extends NamedHost {
  check: UpkeepCheck | undefined;
}

function PackageTable({
  label,
  packages,
}: {
  label: string;
  packages: UpdatePackage[];
}) {
  const { t } = useTranslation();
  const columns: TableColumn<UpdatePackage>[] = [
    {
      id: "name",
      header: t("upkeep.updates.package"),
      cell: (p) => p.name,
      sortValue: (p) => p.name,
      width: 220,
    },
    {
      id: "from",
      header: t("upkeep.updates.from"),
      cell: (p) => p.from ?? t("upkeep.updates.new"),
      mono: true,
      dim: true,
      width: 180,
    },
    {
      id: "to",
      header: t("upkeep.updates.to"),
      cell: (p) => p.to,
      mono: true,
    },
  ];
  return (
    <Table
      label={label}
      columns={columns}
      rows={packages}
      rowKey={(p) => `${p.name} ${p.to}`}
    />
  );
}

/** Shows what an update would change, then starts it. */
export function UpdatesView({
  api,
  hosts,
  onStarted,
  onClose,
}: {
  api: UpkeepApi;
  hosts: NamedHost[];
  onStarted: (runId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { found, again } = useChecks(
    api,
    hosts.map((host) => host.id),
    true,
  );
  const [onlySecurity, setOnlySecurity] = useState(false);
  const [passwords, setPasswords] = useState<TypedPasswords>({});
  const [openHost, setOpenHost] = useState(
    hosts.length === 1 ? hosts[0].id : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();

  const rows: Row[] = hosts.map((host) => ({
    ...host,
    check: found.get(host.id),
  }));
  const picked = (check: UpkeepCheck | undefined): UpdatePackage[] =>
    (onlySecurity ? check?.security : check?.packages) ?? [];
  const ready = rows.filter((row) => picked(row.check).length > 0);
  const count = ready.reduce((sum, row) => sum + picked(row.check).length, 0);
  const locked = rows.filter((row) =>
    needsPassword(row.check?.problem ?? null),
  );
  const offersSecurity = rows.some((row) => row.check?.security);
  const single = hosts.length === 1 ? rows[0] : null;
  const shown = rows.find((row) => row.id === openHost);
  const waiting = found.size < hosts.length;

  const install = async () => {
    const ids = ready.map((row) => row.id);
    const label = t("upkeep.updates.install", { count });
    const title = t("careful.updatesTitle", { count });
    if (!(await askCareful(confirm, ids, { title, confirmLabel: label })))
      return;
    setBusy(true);
    setError("");
    try {
      const { runId } = await api.start("updates", ids, {
        securityOnly: onlySecurity,
        passwords,
      });
      onStarted(runId);
    } catch (err) {
      setError(apiErrorMessage(err, t("upkeep.startFailed")));
      setBusy(false);
    }
  };

  const namesOf = (test: (check: UpkeepCheck) => boolean) =>
    rows
      .filter((row) => row.check && test(row.check))
      .map((row) => row.name)
      .join(", ");
  const kernel = namesOf((check) => check.kernel);
  const self = namesOf((check) => check.self);
  const warnings = [
    kernel && t("upkeep.updates.kernel", { names: kernel }),
    self && t("upkeep.updates.self", { names: self }),
    ...rows
      .filter((row) => row.check?.warning)
      .map((row) => `${row.name}: ${row.check?.warning}`),
  ].filter(Boolean);
  const held = rows.reduce((sum, row) => sum + (row.check?.held ?? 0), 0);
  // The page header has its own line, so the table needs one only below these.
  const hasTop =
    !!error ||
    locked.length > 0 ||
    warnings.length > 0 ||
    held > 0 ||
    offersSecurity;
  const edge = hasTop ? "top" : "none";

  const columns: TableColumn<Row>[] = [
    {
      id: "host",
      header: t("upkeep.host"),
      cell: (row) => row.name,
      sortValue: (row) => row.name,
      width: 220,
    },
    {
      id: "count",
      header: t("hostsPage.updates"),
      cell: (row) =>
        row.check && !row.check.problem
          ? String(row.check.packages.length)
          : "",
      sortValue: (row) => row.check?.packages.length,
      align: "end",
      width: 110,
    },
    {
      id: "security",
      header: t("upkeep.updates.security"),
      cell: (row) =>
        row.check?.security ? String(row.check.security.length) : "",
      sortValue: (row) => row.check?.security?.length,
      align: "end",
      width: 110,
    },
    {
      id: "note",
      header: t("upkeep.note"),
      cell: (row) => {
        if (!row.check) return t("upkeep.updates.checking");
        if (row.check.problem) return problemText(t, row.check);
        return row.check.packages.length ? "" : t("hostsPage.upToDate");
      },
      dim: true,
    },
  ];

  const singleState = () => {
    if (!single) return null;
    if (!single.check)
      return <LoadingState label={t("upkeep.updates.checking")} />;
    if (needsPassword(single.check.problem)) return null;
    if (single.check.problem)
      return (
        <ErrorLine className="p-3">{problemText(t, single.check)}</ErrorLine>
      );
    return picked(single.check).length === 0 ? (
      <EmptyState icon={PackageIcon} title={t("upkeep.updates.none")} />
    ) : null;
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("upkeep.updates.title")}
      icon={<DownloadIcon className="size-icon" />}
      status={single ? single.name : t("upkeep.hosts", { count: hosts.length })}
      actions={
        <Button
          variant="primary"
          busy={busy}
          disabled={busy || count === 0 || waiting}
          onClick={() => void install()}
        >
          {count === 0
            ? t("upkeep.menu.updates")
            : t("upkeep.updates.install", { count })}
        </Button>
      }
      scroll={false}
      bare
    >
      <div className="flex shrink-0 flex-col gap-2 p-3 empty:hidden">
        {error && <ErrorLine>{error}</ErrorLine>}
        {locked.length > 0 && (
          <SudoPasswordRow
            names={locked.map((row) => row.name)}
            wrong={locked.some(
              (row) =>
                passwords[row.id] && row.check?.problem === "wrong_password",
            )}
            onSubmit={(value) => {
              const ids = locked.map((row) => row.id);
              setPasswords((before) => withPassword(before, ids, value));
              again(ids, value);
            }}
          />
        )}
        {warnings.map((text) => (
          <p key={String(text)} className="flex items-start gap-1 text-warn">
            <AlertIcon className="size-icon shrink-0" />
            <span className="min-w-0 text-fg">{text}</span>
          </p>
        ))}
        {held > 0 && (
          <p className="text-fg-dim">
            {t("upkeep.updates.held", { count: held })}
          </p>
        )}
        {offersSecurity && (
          <Label className="flex items-center gap-2">
            <Checkbox
              checked={onlySecurity}
              onCheckedChange={(value) => setOnlySecurity(value === true)}
            />
            {t("upkeep.updates.onlySecurity")}
          </Label>
        )}
      </div>
      {single ? (
        (singleState() ??
        (picked(single.check).length > 0 && (
          <Pane edge={edge} className="flex min-h-0 flex-1 flex-col">
            <PackageTable
              label={t("upkeep.updates.packagesOf", { host: single.name })}
              packages={picked(single.check)}
            />
          </Pane>
        )))
      ) : (
        <>
          <Pane edge={edge} className="flex min-h-0 flex-1 flex-col">
            <Table
              label={t("upkeep.updates.title")}
              columns={columns}
              rows={rows}
              rowKey={(row) => String(row.id)}
              onRowOpen={(row) =>
                setOpenHost(row.id === openHost ? null : row.id)
              }
              openOnClick
            />
          </Pane>
          {shown && picked(shown.check).length > 0 && (
            <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
              <ActionRow>
                <span className="min-w-0 truncate">
                  {t("upkeep.updates.packagesOf", { host: shown.name })}
                </span>
              </ActionRow>
              <PackageTable
                label={t("upkeep.updates.packagesOf", { host: shown.name })}
                packages={picked(shown.check)}
              />
            </Pane>
          )}
        </>
      )}
    </InlineView>
  );
}
