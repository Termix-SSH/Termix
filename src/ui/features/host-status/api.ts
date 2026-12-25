import type { PluginApiClient } from "@/app-api";
import type { HostHistory } from "../../../types/host-status/history.js";

export function createHistoryApi(api: PluginApiClient) {
  return {
    async history(hostId: number): Promise<HostHistory> {
      return (await api.get<HostHistory>(`/history/${hostId}`)).data;
    },

    /** Percent online over the last days, by host id. */
    async percents(
      hostIds: number[],
      days: 7 | 30 | 90,
    ): Promise<Record<string, number | null>> {
      return (
        await api.get<{ percent: Record<string, number | null> }>(
          `/history?hostIds=${hostIds.join(",")}&days=${days}`,
        )
      ).data.percent;
    },

    async csv(hostId: number, zone: string): Promise<Blob> {
      return (
        await api.get<Blob>(
          `/history/${hostId}/csv?zone=${encodeURIComponent(zone)}`,
          { responseType: "blob" },
        )
      ).data;
    },
  };
}

export type HistoryApi = ReturnType<typeof createHistoryApi>;
