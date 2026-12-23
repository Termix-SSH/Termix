import type { PluginHostRecord, StandaloneViewProps } from "@/app-api";
import { StandaloneWindow } from "@/components/standalone-window";
import { WebPageTab } from "./WebPageTab";

/** One page in a browser tab of its own (?view=web-endpoint). */
export function WebPageStandalone({ hostId, params }: StandaloneViewProps) {
  return (
    <StandaloneWindow hostId={hostId}>
      {(host) => (
        <WebPageTab
          standalone
          host={{ ...host, id: String(host.id) } as unknown as PluginHostRecord}
          endpointId={params.get("page") ?? undefined}
        />
      )}
    </StandaloneWindow>
  );
}
