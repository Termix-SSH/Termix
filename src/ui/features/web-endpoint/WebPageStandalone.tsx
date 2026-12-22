import { useTranslation, type StandaloneViewProps } from "@/app-api";
import type { PluginHostRecord } from "@/app-api";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { StandaloneWindow } from "@/components/standalone-window";
import { WebPageTab } from "./WebPageTab";

/** One page in a browser tab of its own (?view=web-endpoint). */
export function WebPageStandalone({ hostId, params }: StandaloneViewProps) {
  const { t } = useTranslation();
  return (
    <StandaloneWindow hostId={hostId}>
      {(host, phase) =>
        host ? (
          <WebPageTab
            standalone
            host={
              { ...host, id: String(host.id) } as unknown as PluginHostRecord
            }
            endpointId={params.get("page") ?? undefined}
          />
        ) : (
          <ConnectionScreen
            status={phase === "loading" ? "connecting" : "error"}
            message={t("tab.connecting")}
            unavailable={
              phase === "loading" ? null : { title: t("tab.noHost") }
            }
          />
        )
      }
    </StandaloneWindow>
  );
}
