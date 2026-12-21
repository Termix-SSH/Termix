import * as React from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { Button, IconButton } from "@/components/button";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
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
import { getUserList } from "@/api/user-management-api";
import { parseServerTime } from "@/lib/server-time";
import { Muted, SettingRow } from "../parts";

const RESOURCE_TYPES = [
  "user",
  "host",
  "credential",
  "plugin",
  "session",
  "api_key",
  "setting",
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

function toApi(filters: Filters): AuditLogFilters {
  const out: AuditLogFilters = {};
  if (filters.userId !== ALL) out.userId = filters.userId;
  if (filters.action !== ALL) out.action = filters.action;
  if (filters.resourceType !== ALL) out.resourceType = filters.resourceType;
  if (filters.success !== ALL) out.success = filters.success === "true";
  if (filters.from) out.startDate = filters.from;
  if (filters.to) out.endDate = filters.to;
  return out;
}

function when(value: string): string {
  try {
    return parseServerTime(value).toLocaleString();
  } catch {
    return value;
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
  const [open, setOpen] = React.useState<number | null>(null);
  const [actions, setActions] = React.useState<string[]>([]);
  const [users, setUsers] = React.useState<{ id: string; name: string }[]>([]);
  // Only the newest request fills the list, so a slow old one never wins.
  const request = React.useRef(0);

  React.useEffect(() => {
    getAuditLogActions()
      .then((answer) => setActions(answer.actions))
      .catch(() => {});
    getUserList({ limit: 200 })
      .then(({ users: list }) =>
        setUsers(
          list.map((user) => ({ id: user.userId, name: user.username })),
        ),
      )
      .catch(() => {});
  }, []);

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
    } catch {
      // The list stays as it was.
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => void load(filters, 1), 300);
    return () => window.clearTimeout(timer);
  }, [filters, load]);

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
      </div>
      {logs.length === 0 && !loading && (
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
              <Facts>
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
