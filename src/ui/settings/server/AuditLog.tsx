import { formatDateTime } from "@/lib/format";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button, IconButton } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ShieldCheckIcon,
  SyncIcon,
  XIcon,
} from "@/components/icons";
import { Input } from "@/components/input";
import { ListCard, ListRow } from "@/components/list";
import { Facts, ToolbarSelect } from "@/components/panel-layout";
import { ComponentSlot } from "@/shell/ActionSlot";
import {
  getAuditLogActions,
  getAuditLogs,
  type AuditLog as AuditEntry,
  type AuditLogFilters,
} from "@/api/audit-log-api";
import {
  AUDIT_EXPORT_PERMISSION,
  checkAuditLog,
  compareAuditHash,
  exportAuditLog,
  getLastAuditCheck,
  type AuditCheckResult,
  type ExportFormat,
} from "@/api/audit-tools-api";
import { getUserList } from "@/api/user-management-api";
import { saveFile } from "@/lib/save-file";
import { usePermissions } from "@/hooks/use-permissions";
import { LoadFailed, Muted, SettingRow } from "../parts";
import { AuditCheckLine } from "./AuditCheckLine";

const RESOURCE_TYPES = [
  "user",
  "host",
  "credential",
  "plugin",
  "session",
  "api_key",
  "setting",
  "snippet",
  "secret_source",
];

const ALL = "all";

interface Filters {
  userId: string;
  action: string;
  resourceType: string;
  success: string;
  from: string;
  to: string;
}

const NO_FILTERS: Filters = {
  userId: ALL,
  action: ALL,
  resourceType: ALL,
  success: ALL,
  from: "",
  to: "",
};

/** What is picked is local time, like the times in the list. */
function utc(value: string): string {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? value : time.toISOString();
}

function toApi(filters: Filters): AuditLogFilters {
  const out: AuditLogFilters = {};
  if (filters.userId !== ALL) out.userId = filters.userId;
  if (filters.action !== ALL) out.action = filters.action;
  if (filters.resourceType !== ALL) out.resourceType = filters.resourceType;
  if (filters.success !== ALL) out.success = filters.success === "true";
  if (filters.from) out.startDate = utc(filters.from);
  if (filters.to) out.endDate = utc(filters.to);
  return out;
}

function when(value: string): string {
  try {
    return formatDateTime(value, { seconds: true });
  } catch {
    return value;
  }
}

/** The entry and hash in a file saved by Download newest hash. */
function readHash(text: string): { id: number; hash: string } | null {
  try {
    const { id, hash } = JSON.parse(text);
    return Number.isInteger(id) && typeof hash === "string"
      ? { id, hash }
      : null;
  } catch {
    return null;
  }
}

/** Who did what on the server, with filters and pages. */
export function AuditLog() {
  const { t } = useTranslation();
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
  const [logs, setLogs] = React.useState<AuditEntry[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [pages, setPages] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [open, setOpen] = React.useState<number | null>(null);
  const [actions, setActions] = React.useState<string[]>([]);
  const [users, setUsers] = React.useState<{ id: string; name: string }[]>([]);
  const [exporting, setExporting] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [check, setCheck] = React.useState<AuditCheckResult | null>(null);
  const mayExport = usePermissions().has(AUDIT_EXPORT_PERMISSION);
  const hashFile = React.useRef<HTMLInputElement>(null);
  // Only the newest request fills the list, so a slow old one never wins.
  const request = React.useRef(0);

  React.useEffect(() => {
    getAuditLogActions()
      .then((answer) => setActions(answer.actions))
      .catch(() => {});
    getUserList()
      .then(({ users: list }) =>
        setUsers(
          list.map((user) => ({ id: user.userId, name: user.username })),
        ),
      )
      .catch(() => {});
  }, []);

  // The server checks every hour. A good result is not worth a line.
  React.useEffect(() => {
    if (!mayExport) return;
    getLastAuditCheck()
      .then((last) => last && !last.ok && setCheck(last))
      .catch(() => {});
  }, [mayExport]);

  const load = React.useCallback(async (next: Filters, at: number) => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const answer = await getAuditLogs({
        ...toApi(next),
        page: at,
        limit: 50,
      });
      if (mine !== request.current) return;
      setLogs(answer.logs);
      setTotal(answer.total);
      setPages(answer.totalPages);
      setPage(at);
      setFailed(false);
    } catch {
      // The list stays as it was.
      if (mine === request.current) setFailed(true);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => void load(filters, 1), 300);
    return () => window.clearTimeout(timer);
  }, [filters, load]);

  const exportAs = async (format: ExportFormat) => {
    setExporting(true);
    try {
      const { name, file } = await exportAuditLog(format, toApi(filters));
      saveFile(name, file);
    } catch {
      toast.error(t("features.audit-tools.export.error"));
    } finally {
      setExporting(false);
    }
  };

  const runCheck = async () => {
    setChecking(true);
    try {
      setCheck(await checkAuditLog());
    } catch {
      toast.error(t("features.audit-tools.check.failed"));
    } finally {
      setChecking(false);
    }
  };

  const compare = async (file: File) => {
    const head = readHash(await file.text().catch(() => ""));
    if (!head) {
      toast.error(t("features.audit-tools.check.notHash"));
      return;
    }
    setChecking(true);
    try {
      setCheck(await compareAuditHash(head));
    } catch {
      toast.error(t("features.audit-tools.check.failed"));
    } finally {
      setChecking(false);
    }
  };

  const set = (key: keyof Filters) => (value: string) =>
    setFilters((current) => ({ ...current, [key]: value }));
  const filtered = Object.keys(NO_FILTERS).some(
    (key) => filters[key as keyof Filters] !== NO_FILTERS[key as keyof Filters],
  );
  const any = (key: string) => ({ value: ALL, label: t(key) });

  return (
    <SettingRow
      id="security.auditLog"
      label={t("admin.sectionAuditLog")}
      hint={t("admin.auditLogTotal", { total })}
      wide
    >
      <div className="flex flex-wrap items-center gap-2">
        <ToolbarSelect
          label={t("admin.auditLogFilterUser")}
          value={filters.userId}
          onChange={set("userId")}
          options={[
            any("admin.accessAnyUser"),
            ...users.map((user) => ({ value: user.id, label: user.name })),
          ]}
        />
        <ToolbarSelect
          label={t("admin.auditLogFilterAction")}
          value={filters.action}
          onChange={set("action")}
          options={[
            any("admin.auditLogAnyAction"),
            ...actions.map((action) => ({
              value: action,
              label: action.replace(/_/g, " "),
            })),
          ]}
        />
        <ToolbarSelect
          label={t("admin.auditLogFilterResourceType")}
          value={filters.resourceType}
          onChange={set("resourceType")}
          options={[
            any("admin.auditLogAnyResource"),
            ...RESOURCE_TYPES.map((type) => ({ value: type, label: type })),
          ]}
        />
        <ToolbarSelect
          label={t("admin.auditLogFilterStatus")}
          value={filters.success}
          onChange={set("success")}
          options={[
            any("admin.auditLogAnyStatus"),
            { value: "true", label: t("admin.auditLogSuccess") },
            { value: "false", label: t("admin.auditLogFailed") },
          ]}
        />
        <Input
          type="datetime-local"
          aria-label={t("admin.auditLogFilterFrom")}
          title={t("admin.auditLogFilterFrom")}
          value={filters.from}
          onChange={(event) => set("from")(event.target.value)}
          className="w-auto"
        />
        <Input
          type="datetime-local"
          aria-label={t("admin.auditLogFilterTo")}
          title={t("admin.auditLogFilterTo")}
          value={filters.to}
          onChange={(event) => set("to")(event.target.value)}
          className="w-auto"
        />
        <ComponentSlot
          slotId="audit.toolbar"
          props={{ filters: toApi(filters) }}
        />
        {filtered && (
          <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
            <XIcon />
            {t("admin.auditLogClearFilters")}
          </Button>
        )}
        <IconButton
          label={t("common.refresh")}
          disabled={loading}
          onClick={() => void load(filters, page)}
        >
          <SyncIcon />
        </IconButton>
        {mayExport && (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={exporting}>
                  <DownloadIcon />
                  {t("features.audit-tools.export.title")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => void exportAs("csv")}>
                  {t("features.audit-tools.export.csv")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportAs("ndjson")}>
                  {t("features.audit-tools.export.ndjson")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button disabled={checking} onClick={() => void runCheck()}>
              <ShieldCheckIcon />
              {t("features.audit-tools.check.run")}
            </Button>
            <Button
              variant="ghost"
              disabled={checking}
              title={t("features.audit-tools.check.compareHint")}
              onClick={() => hashFile.current?.click()}
            >
              {t("features.audit-tools.check.compare")}
            </Button>
            <input
              ref={hashFile}
              type="file"
              accept=".json,application/json"
              className="hidden"
              data-testid="audit-hash-file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void compare(file);
                event.target.value = "";
              }}
            />
          </>
        )}
      </div>
      {check && <AuditCheckLine result={check} />}
      {failed && <LoadFailed onRetry={() => void load(filters, page)} />}
      {logs.length === 0 && !loading && !failed && (
        <Muted>{t("admin.auditLogEmpty")}</Muted>
      )}
      <div className="flex flex-col gap-2">
        {logs.map((log) => (
          <ListCard key={log.id}>
            <ListRow
              title={(log.action || "unknown").replace(/_/g, " ")}
              selected={open === log.id}
              onSelect={() => setOpen(open === log.id ? null : log.id)}
              end={
                <Badge variant={log.success ? "ok" : "error"}>
                  {log.success
                    ? t("admin.auditLogSuccess")
                    : t("admin.auditLogFailed")}
                </Badge>
              }
            />
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-small text-fg-dim">
              <Facts wrap>
                {log.resourceType}
                {log.resourceName || null}
                {log.username}
                {when(log.timestamp)}
              </Facts>
            </div>
            {open === log.id && (
              <div className="flex flex-col gap-1 px-2 py-2 text-small text-fg-dim">
                {log.ipAddress && (
                  <span>
                    {t("admin.auditLogIp")}: {log.ipAddress}
                  </span>
                )}
                {log.resourceId && (
                  <span>
                    {t("admin.auditLogResourceId")}: {log.resourceId}
                  </span>
                )}
                {log.details && (
                  <span className="break-all font-mono">{log.details}</span>
                )}
                {log.errorMessage && (
                  <span className="text-error">{log.errorMessage}</span>
                )}
              </div>
            )}
          </ListCard>
        ))}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between">
          <IconButton
            label={t("common.previous")}
            disabled={page <= 1 || loading}
            onClick={() => void load(filters, page - 1)}
          >
            <ChevronLeftIcon />
          </IconButton>
          <span className="text-small text-fg-dim">
            {t("admin.auditLogPage", { page, totalPages: pages, total })}
          </span>
          <IconButton
            label={t("common.next")}
            disabled={page >= pages || loading}
            onClick={() => void load(filters, page + 1)}
          >
            <ChevronRightIcon />
          </IconButton>
        </div>
      )}
    </SettingRow>
  );
}
