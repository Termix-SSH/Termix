import type {
  CompareRange,
  CompareResult,
  HistoryMetric,
} from "../../../types/host-metrics/series.js";
import { useMemo } from "react";
import { usePluginApi, type PluginApiClient } from "@/app-api";
import { rememberHostOs } from "@/hosts/host-os";
import type { HostMetricsLayout } from "../../../types/host-metrics/host-metrics.js";
import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";
import type {
  LayoutTemplate,
  LayoutTemplateHost,
  LayoutTemplateApplyResult,
} from "../../../types/host-metrics/layout-templates.js";

// Every call is keyed by a host's numeric database id, and the receiving
// backend must own that host in its own database: a synced host has a
// different numeric id on each side. They always target this backend.

export interface MetricsHistoryRow {
  ts: string;
  cpu_percent: number | null;
  mem_percent: number | null;
  swap_percent?: number | null;
  disk_percent: number | null;
  net_rx_bytes: number | null;
  net_tx_bytes: number | null;
}

interface MetricsHistoryResponse {
  rows: MetricsHistoryRow[];
  fromTs: string;
  toTs: string;
}

interface ConnectionLogEntry {
  type: "info" | "success" | "warning" | "error";
  stage: string;
  message: string;
  details?: Record<string, unknown>;
}

interface StartMetricsResult {
  success: boolean;
  status?: "passphrase_required" | "password_required";
  requires_totp?: boolean;
  sessionId?: string;
  prompt?: string;
  viewerSessionId?: string;
  connectionLogs?: ConnectionLogEntry[];
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

function bodyOf(error: unknown): Record<string, unknown> | undefined {
  return (error as { response?: { data?: Record<string, unknown> } })?.response
    ?.data;
}

export interface MetricsSummaryRow {
  hostId: number;
  cpu: number | null;
  memory: number | null;
  disk: number | null;
  lastChecked: string;
}

export type HealthLevel = "ok" | "warn" | "crit";

export interface DashboardHealth {
  hostId: number;
  level: HealthLevel;
  checks: Array<{
    id: string;
    name: string;
    level: HealthLevel;
    detail: string | null;
    ts: string;
  }>;
}

/**
 * The plugin's routes, relative to /plugin-api/host-metrics/. `needs` are the
 * ids of the cards a viewer shows: the host is only asked for those.
 */
export function createHostMetricsApi(api: PluginApiClient) {
  return {
    /** The newest sample already collected for every reachable host. */
    async summary(): Promise<MetricsSummaryRow[]> {
      return (await api.get<MetricsSummaryRow[]>("/metrics/summary")).data;
    },

    /** Latest stored results of the checks shown on the dashboard. */
    async healthSummary(): Promise<DashboardHealth[]> {
      return (await api.get<DashboardHealth[]>("/health/summary")).data;
    },

    async getMetrics(hostId: number): Promise<ServerMetrics | null> {
      try {
        const data = (await api.get<ServerMetrics>(`/metrics/${hostId}`)).data;
        rememberHostOs(hostId, data?.system?.os);
        return data;
      } catch (error) {
        // No sample yet, or metrics are off for the host.
        if (statusOf(error) === 404) return null;
        throw error;
      }
    },

    /** Throws an Error carrying the server's connectionLogs on failure. */
    async startMetrics(
      hostId: number,
      {
        keyPassword,
        needs,
      }: { keyPassword?: string; needs?: readonly string[] } = {},
    ): Promise<StartMetricsResult> {
      try {
        return (
          await api.post<StartMetricsResult>(`/metrics/start/${hostId}`, {
            keyPassword,
            needs,
          })
        ).data;
      } catch (error) {
        const body = bodyOf(error);
        // Not a failure to retry: nothing is saved to sign in with.
        if (body?.status === "password_required") {
          return body as unknown as StartMetricsResult;
        }
        if (body?.connectionLogs) {
          const wrapped = new Error(
            String(body.error || body.message || "Failed to start metrics"),
          );
          Object.assign(wrapped, { connectionLogs: body.connectionLogs });
          throw wrapped;
        }
        throw error;
      }
    },

    async stopMetrics(hostId: number, viewerSessionId?: string) {
      await api.post(`/metrics/stop/${hostId}`, { viewerSessionId });
    },

    async submitTotp(
      sessionId: string,
      totpCode: string,
      needs?: readonly string[],
    ): Promise<{ success: boolean; viewerSessionId?: string }> {
      return (
        await api.post<{ success: boolean; viewerSessionId?: string }>(
          "/metrics/connect-totp",
          { sessionId, totpCode, needs },
        )
      ).data;
    },

    /** False when the server no longer knows the viewer. */
    async heartbeat(
      viewerSessionId: string,
      needs?: readonly string[],
    ): Promise<boolean> {
      try {
        await api.post("/metrics/heartbeat", { viewerSessionId, needs });
        return true;
      } catch (error) {
        if (statusOf(error) === 404) return false;
        throw error;
      }
    },

    async registerViewer(
      hostId: number,
      needs?: readonly string[],
    ): Promise<{
      success: boolean;
      viewerSessionId?: string;
      skipped?: boolean;
      reason?: string;
    }> {
      return (await api.post("/metrics/register-viewer", { hostId, needs }))
        .data as {
        success: boolean;
        viewerSessionId?: string;
        skipped?: boolean;
        reason?: string;
      };
    },

    async unregisterViewer(hostId: number, viewerSessionId: string) {
      await api.post("/metrics/unregister-viewer", {
        hostId,
        viewerSessionId,
      });
    },

    async getMetricsHistory(
      hostId: number,
      opts: { range?: string; from?: string; to?: string },
    ): Promise<MetricsHistoryResponse> {
      return (
        await api.get<MetricsHistoryResponse>(`/metrics/history/${hostId}`, {
          params: opts,
        })
      ).data;
    },

    async getHostMetricsLayout(
      hostId: number,
    ): Promise<HostMetricsLayout | null> {
      try {
        const res = await api.get<{ layout?: HostMetricsLayout }>(
          `/host-metrics/preferences/${hostId}`,
        );
        return res.data?.layout ?? null;
      } catch (error) {
        if (statusOf(error) === 404) return null;
        throw error;
      }
    },

    async saveHostMetricsLayout(hostId: number, layout: HostMetricsLayout) {
      await api.post(`/host-metrics/preferences/${hostId}`, layout);
    },

    async compareHosts(
      hostIds: number[],
      metric: HistoryMetric,
      range: CompareRange,
    ): Promise<CompareResult> {
      return (
        await api.get<CompareResult>(
          `/metrics/compare?hostIds=${hostIds.join(",")}&metric=${metric}&range=${range}`,
        )
      ).data;
    },

    async exportHistoryCsv(
      hostId: number,
      {
        days,
        metrics,
        zone,
      }: { days: number; metrics: HistoryMetric[]; zone: string },
    ): Promise<Blob> {
      return (
        await api.get<Blob>(
          `/metrics/export/${hostId}?days=${days}&metrics=${metrics.join(",")}&zone=${encodeURIComponent(zone)}`,
          { responseType: "blob" },
        )
      ).data;
    },

    async exportData(history: boolean) {
      return (
        await api.get<Record<string, unknown>>(
          `/export${history ? "?history=1" : ""}`,
        )
      ).data;
    },

    async importData(
      data: Record<string, unknown>,
      options: { overwrite: boolean; history: boolean },
    ) {
      return (
        await api.post<{
          imported: number;
          updated: number;
          skipped: number;
          failed: number;
          errors: string[];
        }>("/import", { data, ...options })
      ).data;
    },

    async getLayoutTemplates() {
      return (
        await api.get<{ templates: LayoutTemplate[] }>(
          "/host-metrics/layout-templates",
        )
      ).data.templates;
    },

    async createLayoutTemplate(template: Omit<LayoutTemplate, "id">) {
      return (
        await api.post<LayoutTemplate>(
          "/host-metrics/layout-templates",
          template,
        )
      ).data;
    },

    async deleteLayoutTemplate(id: number) {
      await api.delete(`/host-metrics/layout-templates/${id}`);
    },

    async getLayoutTemplateHosts() {
      return (
        await api.get<{ hosts: LayoutTemplateHost[] }>(
          "/host-metrics/layout-templates/hosts",
        )
      ).data.hosts;
    },

    async applyLayoutTemplate(id: number, hostIds: number[]) {
      return (
        await api.post<{ results: LayoutTemplateApplyResult[] }>(
          `/host-metrics/layout-templates/${id}/apply`,
          { hostIds },
        )
      ).data.results;
    },

    /** GET a manager resource (read). */
    async managerGet<T>(
      hostId: number,
      resource: string,
      params?: Record<string, string | number>,
    ): Promise<T> {
      return (
        await api.get<T>(`/host-metrics/managers/${resource}/${hostId}`, {
          params,
        })
      ).data;
    },

    /** POST a manager action: /managers/{resource}/{id}[/{action}]. */
    async managerPost<T>(
      hostId: number,
      resource: string,
      body: unknown,
      action?: string,
    ): Promise<T> {
      const suffix = action ? `/${action}` : "";
      return (
        await api.post<T>(
          `/host-metrics/managers/${resource}/${hostId}${suffix}`,
          body,
        )
      ).data;
    },
  };
}

export type HostMetricsApi = ReturnType<typeof createHostMetricsApi>;

export function useHostMetricsApi(): HostMetricsApi {
  const api = usePluginApi();
  return useMemo(() => createHostMetricsApi(api), [api]);
}
