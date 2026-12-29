import type { PluginApiClient } from "@/app-api";
import type {
  UpkeepAction,
  UpkeepCheck,
  UpkeepRun,
} from "../../../../types/host-metrics/upkeep.js";

/** Typed sudo passwords by host id. */
export type TypedPasswords = Record<number, string>;

/** Keeps what was typed for other hosts, which can have another password. */
export function withPassword(
  before: TypedPasswords,
  hostIds: number[],
  value: string,
): TypedPasswords {
  return { ...before, ...Object.fromEntries(hostIds.map((id) => [id, value])) };
}

export function createUpkeepApi(api: PluginApiClient) {
  return {
    /** May answer with `pending`. Asking again waits for the same check. */
    async check(
      hostId: number,
      options: { updates: boolean; sudoPassword?: string },
    ): Promise<UpkeepCheck> {
      return (await api.post<UpkeepCheck>(`/upkeep/check/${hostId}`, options))
        .data;
    },

    async start(
      action: UpkeepAction,
      hostIds: number[],
      options: { securityOnly?: boolean; passwords?: TypedPasswords } = {},
    ): Promise<{ runId: string; jobId: string }> {
      const { securityOnly, passwords } = options;
      return (
        await api.post<{ runId: string; jobId: string }>("/upkeep/runs", {
          action,
          hostIds,
          securityOnly,
          sudoPasswords: passwords,
        })
      ).data;
    },

    async getRun(id: string): Promise<UpkeepRun> {
      return (
        await api.get<UpkeepRun>(`/upkeep/runs/${encodeURIComponent(id)}`)
      ).data;
    },
  };
}

export type UpkeepApi = ReturnType<typeof createUpkeepApi>;
