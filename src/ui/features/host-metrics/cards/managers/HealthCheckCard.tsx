import { SmoothSparkline as Sparkline } from "../SmoothCharts";
import { IconButton, Button, AddButton } from "@/components/button";
import { Select } from "@/components/select";
import { useEffect, useMemo, useState } from "react";
import {
  AlertIcon,
  CheckCircleIcon,
  PencilIcon,
  PlayIcon,
  PulseIcon,
  TrashIcon,
  XCircleIcon,
} from "@/components/icons";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";
import { useHostMetricsApi } from "../../host-metrics-api";
import { useManagerData, extractError } from "./useManagerData";
import { ManagerCardShell } from "./ManagerShell";

import { fieldClass, fieldHeightClass } from "@/components/control-styles";
import { cn } from "@/lib/utils";
import { kit } from "@/components/kit-looks";
type ScriptKind = "status" | "number" | "text";
type DiskKind = "space" | "inodes";

interface HealthCheck {
  id: string;
  name: string;
  type: "tcp" | "http" | "script" | "disk";
  target: string;
  port?: number;
  path?: string;
  command?: string;
  kind?: ScriptKind | DiskKind;
  unit?: string;
  warn?: number | null;
  crit?: number | null;
  below?: boolean;
  dashboard?: boolean;
}
interface HealthResult {
  checkId: string;
  ok: boolean;
  latencyMs: number | null;
  detail: string;
  value?: number | null;
  level?: "ok" | "warn" | "crit";
}
interface HistoryRow {
  checkId: string;
  ts: string;
  ok: boolean;
  latencyMs: number | null;
  detail?: string | null;
}

const inputClass = cn(fieldClass, fieldHeightClass);

function optionalNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** What a check row shows next to its name. */
function checkSummary(check: HealthCheck): string {
  if (check.type === "tcp") return `${check.target}:${check.port}`;
  if (check.type === "script") return check.command ?? "";
  return check.target;
}

/** Changing the type keeps only what the new one uses. */
function typePatch(
  check: HealthCheck,
  type: HealthCheck["type"],
): Partial<HealthCheck> {
  const target = check.type === "disk" ? "" : check.target;
  if (type === "script") return { type, target, kind: "status" };
  if (type === "disk")
    return { type, target: "/", kind: "inodes", warn: 80, crit: 90 };
  return { type, target, kind: undefined };
}

const hasDetail = (check: HealthCheck) =>
  check.type === "script" || check.type === "disk";

/** One charted number, in what the check measures. */
function chartText(check: HealthCheck, value: number): string {
  if (!hasDetail(check)) return `${Math.round(value)}ms`;
  return `${value}${check.type === "disk" ? "%" : (check.unit ?? "")}`;
}

/** The numbers to chart for a check: latency, or a script's value. */
function chartValues(check: HealthCheck, rows: HistoryRow[]): number[] {
  if (!hasDetail(check)) return rows.map((h) => h.latencyMs ?? 0);
  if (check.type === "script" && check.kind !== "number") return [];
  return rows
    .map((h) => Number.parseFloat(h.detail ?? ""))
    .filter((v) => Number.isFinite(v));
}
interface HealthData {
  checks: HealthCheck[];
  intervalSeconds?: number;
  results: HealthResult[];
  history: HistoryRow[];
}

function newCheck(): HealthCheck {
  return {
    id: `c_${Math.random().toString(36).slice(2, 9)}`,
    name: "",
    type: "tcp",
    target: "",
    port: 80,
  };
}

/** Where a value starts to warn and to fail. */
function LimitFields({
  check,
  onChange,
}: {
  check: HealthCheck;
  onChange: (id: string, patch: Partial<HealthCheck>) => void;
}) {
  const { t } = useTranslation();
  const limits = [
    ["warn", t("hostMetrics.managers.healthWarn")],
    ["crit", t("hostMetrics.managers.healthCrit")],
  ] as const;
  return limits.map(([field, label]) => (
    <input
      key={field}
      type="number"
      aria-label={label}
      title={label}
      value={check[field] ?? ""}
      onChange={(e) =>
        onChange(check.id, { [field]: optionalNumber(e.target.value) })
      }
      placeholder={label}
      className={`${inputClass} w-short-field`}
    />
  ));
}

export function HealthCheckCard({
  hostId,
  windows = false,
}: {
  hostId: number | null;
  /** The TCP, HTTP and disk checks run Unix commands. */
  windows?: boolean;
}) {
  const { managerPost } = useHostMetricsApi();
  const { t } = useTranslation();
  const { data, loading, error, refresh } = useManagerData<HealthData>(
    hostId,
    "health",
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<HealthCheck[]>([]);
  const [intervalMinutes, setIntervalMinutes] = useState(5);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (data?.checks && !editing) setDraft(data.checks);
  }, [data?.checks, editing]);

  useEffect(() => {
    if (data?.intervalSeconds && !editing) {
      setIntervalMinutes(Math.max(1, Math.round(data.intervalSeconds / 60)));
    }
  }, [data?.intervalSeconds, editing]);

  const byCheck = useMemo(() => {
    const map = new Map<string, HistoryRow[]>();
    for (const h of data?.history ?? []) {
      const arr = map.get(h.checkId) ?? [];
      arr.push(h);
      map.set(h.checkId, arr);
    }
    return map;
  }, [data?.history]);

  const save = async () => {
    if (hostId == null) return;
    for (const c of draft) {
      const missing =
        c.type === "script"
          ? !c.name.trim() || !c.command?.trim()
          : !c.name.trim() || !c.target.trim();
      if (missing) {
        toast.error(t("hostMetrics.managers.healthMissingFields"));
        return;
      }
    }
    setSaving(true);
    try {
      const res = await managerPost<{ success: boolean }>(
        hostId,
        "health",
        {
          checks: draft,
          intervalSeconds:
            Math.min(1440, Math.max(1, Math.round(intervalMinutes) || 5)) * 60,
        },
        "config",
      );
      if (res.success) {
        toast.success(t("hostMetrics.managers.healthSaved"));
        setEditing(false);
        refresh();
      } else {
        toast.error(t("hostMetrics.managers.actionFailed"));
      }
    } catch (e) {
      toast.error(extractError(e, t).message);
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    if (hostId == null) return;
    setRunning(true);
    try {
      await managerPost(hostId, "health", {}, "run");
      refresh();
    } catch (e) {
      toast.error(extractError(e, t).message);
    } finally {
      setRunning(false);
    }
  };

  const updateDraft = (id: string, patch: Partial<HealthCheck>) =>
    setDraft((d) => d.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  return (
    <ManagerCardShell
      title={t("hostMetrics.managers.healthCheck")}
      icon={<PulseIcon className="size-icon" />}
      loading={loading}
      error={error}
      onRefresh={refresh}
      headerExtra={
        editing ? (
          <>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setEditing(false);
                setDraft(data?.checks ?? []);
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={saving}
              onClick={save}
            >
              {t("common.save")}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              size="xs"
              disabled={running || (data?.checks?.length ?? 0) === 0}
              onClick={runNow}
            >
              <PlayIcon className="size-3" />
              {t("hostMetrics.managers.healthRun")}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
              <PencilIcon className="size-3" />
              {t("common.edit")}
            </Button>
          </>
        )
      }
    >
      {windows && (
        <p className="pb-2 text-small text-fg-dim">
          {t("hostStatsNotes.windowsChecks")}
        </p>
      )}
      {editing ? (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-small text-fg-dim">
            {t("hostMetrics.managers.healthInterval")}
            <input
              type="number"
              min={1}
              max={1440}
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(Number(e.target.value))}
              className={cn(fieldClass, "h-control w-short-field")}
            />
          </label>
          {draft.map((c) => (
            <div
              key={c.id}
              className={`flex flex-col gap-1 rounded-control p-2 ${kit.hoverFill} ${kit.lineBox}`}
            >
              <div className="flex items-center gap-1">
                <input
                  aria-label={t("hostMetrics.managers.healthName")}
                  value={c.name}
                  onChange={(e) => updateDraft(c.id, { name: e.target.value })}
                  placeholder={t("hostMetrics.managers.healthName")}
                  className={cn(fieldClass, "h-control flex-1")}
                />
                <Select
                  className="w-auto"
                  aria-label={t("hostMetrics.managers.healthType")}
                  value={c.type}
                  onChange={(e) => {
                    const type = e.target.value as HealthCheck["type"];
                    updateDraft(c.id, typePatch(c, type));
                  }}
                >
                  <option value="tcp">TCP</option>
                  <option value="http">HTTP</option>
                  <option value="script">
                    {t("hostMetrics.managers.healthScript")}
                  </option>
                  <option value="disk">
                    {t("hostMetrics.managers.healthDisk")}
                  </option>
                </Select>
                <IconButton
                  label={t("common.remove")}
                  onClick={() =>
                    setDraft((d) => d.filter((x) => x.id !== c.id))
                  }
                >
                  <TrashIcon />
                </IconButton>
              </div>
              {c.type === "script" ? (
                <div className="flex flex-col gap-1">
                  <textarea
                    aria-label={t("hostMetrics.managers.healthCommand")}
                    value={c.command ?? ""}
                    onChange={(e) =>
                      updateDraft(c.id, { command: e.target.value })
                    }
                    placeholder={t("hostMetrics.managers.healthCommand")}
                    rows={2}
                    className={cn(
                      fieldClass,
                      "min-h-touch resize-y py-1 font-mono",
                    )}
                  />
                  <div className="flex flex-wrap items-center gap-1">
                    <Select
                      className="w-auto"
                      aria-label={t("hostMetrics.managers.healthType")}
                      value={c.kind ?? "status"}
                      onChange={(e) =>
                        updateDraft(c.id, {
                          kind: e.target.value as ScriptKind,
                        })
                      }
                    >
                      <option value="status">
                        {t("hostMetrics.managers.healthKindStatus")}
                      </option>
                      <option value="number">
                        {t("hostMetrics.managers.healthKindNumber")}
                      </option>
                      <option value="text">
                        {t("hostMetrics.managers.healthKindText")}
                      </option>
                    </Select>
                    {c.kind === "number" && (
                      <>
                        <input
                          aria-label={t("hostMetrics.managers.healthUnit")}
                          value={c.unit ?? ""}
                          onChange={(e) =>
                            updateDraft(c.id, { unit: e.target.value })
                          }
                          placeholder={t("hostMetrics.managers.healthUnit")}
                          className={`${inputClass} w-touch`}
                        />
                        <LimitFields check={c} onChange={updateDraft} />
                        <label className="flex items-center gap-1 text-small text-fg-dim">
                          <input
                            type="checkbox"
                            checked={c.below === true}
                            onChange={(e) =>
                              updateDraft(c.id, { below: e.target.checked })
                            }
                          />
                          {t("hostMetrics.managers.healthBelow")}
                        </label>
                      </>
                    )}
                  </div>
                  <span className="text-small text-fg-dim">
                    {t(
                      `hostMetrics.managers.healthKindHint.${c.kind ?? "status"}`,
                    )}
                  </span>
                </div>
              ) : c.type === "disk" ? (
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <input
                      aria-label={t("hostMetrics.managers.healthPath")}
                      value={c.target}
                      onChange={(e) =>
                        updateDraft(c.id, { target: e.target.value })
                      }
                      placeholder={t("hostMetrics.managers.healthPath")}
                      className={cn(fieldClass, "h-control flex-1 font-mono")}
                    />
                    <Select
                      className="w-auto"
                      aria-label={t("hostMetrics.managers.healthType")}
                      value={c.kind}
                      onChange={(e) =>
                        updateDraft(c.id, { kind: e.target.value as DiskKind })
                      }
                    >
                      <option value="space">
                        {t("hostMetrics.managers.healthSpace")}
                      </option>
                      <option value="inodes">{t("hostMetrics.inodes")}</option>
                    </Select>
                    <LimitFields check={c} onChange={updateDraft} />
                  </div>
                  <span className="text-small text-fg-dim">
                    {t("hostMetrics.managers.healthDiskHint")}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1">
                  <input
                    aria-label={t("hostMetrics.managers.healthTarget")}
                    value={c.target}
                    onChange={(e) =>
                      updateDraft(c.id, { target: e.target.value })
                    }
                    placeholder={t("hostMetrics.managers.healthTarget")}
                    className={cn(fieldClass, "h-control flex-1 font-mono")}
                  />
                  {c.type === "tcp" ? (
                    <input
                      aria-label={t("hostMetrics.ports.port")}
                      type="number"
                      value={c.port ?? ""}
                      onChange={(e) =>
                        updateDraft(c.id, { port: Number(e.target.value) })
                      }
                      placeholder={t("hostMetrics.ports.port")}
                      className={cn(fieldClass, "h-control w-short-field")}
                    />
                  ) : (
                    <input
                      aria-label={t("hostMetrics.managers.healthPath")}
                      value={c.path ?? ""}
                      onChange={(e) =>
                        updateDraft(c.id, { path: e.target.value })
                      }
                      placeholder="/health"
                      className={cn(
                        fieldClass,
                        "h-control w-compact-list font-mono",
                      )}
                    />
                  )}
                </div>
              )}
              <label className="flex items-center gap-1 text-small text-fg-dim">
                <input
                  type="checkbox"
                  checked={c.dashboard === true}
                  onChange={(e) =>
                    updateDraft(c.id, { dashboard: e.target.checked })
                  }
                />
                {t("hostMetrics.managers.healthDashboard")}
              </label>
            </div>
          ))}
          <AddButton
            className="self-start"
            onClick={() => setDraft((d) => [...d, newCheck()])}
            label={t("hostMetrics.managers.healthAddCheck")}
          />
        </div>
      ) : (data?.checks?.length ?? 0) === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <span className="text-small text-fg-dim">
            {t("hostMetrics.managers.noHealthChecks")}
          </span>
          <AddButton
            onClick={() => setEditing(true)}
            label={t("hostMetrics.managers.healthAddCheck")}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {(data?.checks ?? []).map((check) => {
            const result = data?.results?.find((r) => r.checkId === check.id);
            const hist = (byCheck.get(check.id) ?? []).slice().reverse();
            const chart = chartValues(check, hist);
            const level =
              result?.level ?? (result ? (result.ok ? "ok" : "crit") : null);
            const upPct =
              hist.length > 0
                ? Math.round(
                    (hist.filter((h) => h.ok).length / hist.length) * 100,
                  )
                : null;
            return (
              <div
                key={check.id}
                className={`flex flex-col gap-1 rounded-control p-2 ${kit.hoverFill} ${kit.lineBox}`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {level === "ok" ? (
                      <CheckCircleIcon className="size-icon text-accent" />
                    ) : level === "warn" ? (
                      <AlertIcon className="size-icon text-warn" />
                    ) : (
                      <XCircleIcon className="size-icon text-error" />
                    )}
                    <span className="text-small font-strong">{check.name}</span>
                    <span className="max-w-menu truncate font-mono text-small text-fg-dim">
                      {checkSummary(check)}
                    </span>
                  </div>
                  <span className="flex gap-2 font-mono text-small text-fg-dim">
                    <span
                      className={
                        level === "warn"
                          ? "text-warn"
                          : level === "crit" && hasDetail(check)
                            ? "text-error"
                            : undefined
                      }
                    >
                      {hasDetail(check)
                        ? (result?.detail ?? "-")
                        : result?.latencyMs != null
                          ? `${result.latencyMs}ms`
                          : "-"}
                    </span>
                    {upPct != null && <span>{upPct}%</span>}
                  </span>
                </div>
                {chart.length > 1 && (
                  <Sparkline
                    data={chart}
                    height={28}
                    showLastDot={false}
                    format={(value) => chartText(check, value)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </ManagerCardShell>
  );
}
