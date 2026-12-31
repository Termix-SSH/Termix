import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { connectionTarget } from "@/components/connection/connection-status";
import { handleLayoutHistoryKeyDown } from "@/components/card-grid";
import { useTranslation } from "@/app-api";
import React from "react";
import { HistoryRangeProvider } from "./cards/history-range";
import { HostMetricsGrid } from "./HostMetricsGrid";
import { LayoutTemplates } from "./LayoutTemplates";
import { DataTransfer } from "./DataTransfer";
import { MetricsToolbar } from "./MetricsToolbar";
import type { MetricsHostConfig } from "./host-config";
import { useMetricsCards } from "./hooks/useMetricsCards";
import { useMetricsConnection } from "./hooks/useMetricsConnection";
import { useMetricsReadings } from "./hooks/useMetricsReadings";
import { usePageVisible } from "./hooks/usePageVisible";
import { useTabHost } from "./hooks/useTabHost";
import { useViewerSession } from "./hooks/useViewerSession";

interface HostMetricsProps {
  hostConfig?: MetricsHostConfig;
  title?: string;
  isVisible?: boolean;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
  onOpenTerminal?: () => void;
  /** Closes the tab, when the person will not answer the sign in question. */
  onClose?: () => void;
}

/** Everything the tab shows until the cards can. */
function MetricsConnectionScreen({
  host,
  connection,
  failed,
  onEditHost,
  onOpenTerminal,
}: {
  host: MetricsHostConfig | undefined;
  connection: ReturnType<typeof useMetricsConnection>;
  failed: boolean;
  onEditHost?: () => void;
  onOpenTerminal?: () => void;
}) {
  const { t } = useTranslation();
  const { retry } = connection;
  return (
    <ConnectionScreen
      status={failed ? "error" : connection.status}
      unavailable={
        connection.loginMissing
          ? { title: t("hostMetrics.needsPassword") }
          : null
      }
      host={host?.name || host?.ip}
      message={t("hostMetrics.connecting")}
      detail={host ? connectionTarget(host) : undefined}
      attempt={retry.attempt}
      maxAttempts={retry.maxAttempts}
      nextRetryInMs={retry.nextRetryInMs}
      onManualRetry={retry.retryNow}
      onEditHost={onEditHost}
      onOpenTerminal={onOpenTerminal}
      noAnswerAction={!!host?.id && <WakeButton hostId={host.id} />}
      checkAction={<CheckButton host={host} />}
    />
  );
}

/** Who to sign in to, as the passphrase dialog shows it. */
const dialogHost = (host: MetricsHostConfig | undefined) => ({
  ip: host?.ip ?? "",
  port: host?.port ?? 22,
  username: host?.username ?? "",
  name: host?.name,
});

function HostMetricsInner({
  hostConfig,
  isVisible = true,
  onEditHost,
  onOpenTerminal,
  onClose,
}: HostMetricsProps): React.ReactElement {
  const isPageVisible = usePageVisible();
  const { host, hostId, settings, serverStatus, setServerStatus } = useTabHost(
    hostConfig,
    () => readings.clear(),
  );
  const metricsEnabled = settings.metricsEnabled !== false;

  const readings = useMetricsReadings({
    hostId,
    isVisible,
    isPageVisible,
    online: serverStatus === "online",
  });
  const { metrics, histories } = readings;
  const cards = useMetricsCards({
    hostId,
    enabledWidgets: settings.enabledWidgets,
    metrics: readings.liveMetrics,
    histories,
  });
  const { preferences } = cards;
  const editMode = preferences.isEditing;

  const [templatesOpen, setTemplatesOpen] = React.useState(false);
  React.useEffect(() => setTemplatesOpen(false), [hostId]);
  const [transferOpen, setTransferOpen] = React.useState(false);

  const viewer = useViewerSession({
    hostId,
    needsKey: cards.needsKey,
    visible: isVisible && isPageVisible,
    onData: readings.setMetrics,
  });

  const connection = useMetricsConnection({
    host,
    metricsEnabled,
    intervalSeconds: settings.metricsInterval,
    isPageVisible,
    hasMetrics: !!metrics,
    viewer,
    show: readings.show,
    receive: readings.receive,
    setServerStatus,
    onClose,
  });
  const { totp, passphrase } = connection;

  const showCards =
    metricsEnabled && connection.status === "connected" && metrics;
  const showOffline =
    metricsEnabled &&
    connection.status !== "connecting" &&
    !metrics &&
    serverStatus === "offline";

  return (
    <div
      style={{ opacity: isVisible ? 1 : 0, height: "100%", width: "100%" }}
      className="relative flex flex-col overflow-hidden"
      tabIndex={-1}
      onKeyDown={(event) =>
        handleLayoutHistoryKeyDown(event, {
          editMode,
          isVisible,
          canUndo: preferences.canUndo,
          canRedo: preferences.canRedo,
          undo: preferences.undo,
          redo: preferences.redo,
        })
      }
    >
      <HistoryRangeProvider hostId={hostId}>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {!totp.required &&
              (connection.status === "connected" || showOffline) && (
                <MetricsToolbar
                  host={host}
                  preferences={preferences}
                  enabledWidgets={settings.enabledWidgets}
                  showRange={!!showCards}
                  isRefreshing={connection.isRefreshing}
                  onRefresh={connection.refresh}
                  onOpenTemplates={() => setTemplatesOpen(true)}
                  onOpenTransfer={() => setTransferOpen(true)}
                />
              )}

            {showCards && (
              <HostMetricsGrid
                key={hostId}
                layout={cards.gridLayout}
                editMode={editMode && isVisible}
                renderCard={cards.renderCard}
                cardCatalog={cards.cardCatalog}
                cardLabel={cards.cardLabel}
                onChange={preferences.setLayout}
              />
            )}
          </div>

          {metricsEnabled && !totp.required && (
            <MetricsConnectionScreen
              host={host}
              connection={connection}
              failed={!!showOffline}
              onEditHost={onEditHost}
              onOpenTerminal={onOpenTerminal}
            />
          )}
        </div>
      </HistoryRangeProvider>

      {transferOpen && <DataTransfer onClose={() => setTransferOpen(false)} />}

      {templatesOpen && hostId != null && (
        <LayoutTemplates
          key={hostId}
          layout={preferences.layout}
          cardLabel={cards.cardLabel}
          onClose={() => setTemplatesOpen(false)}
          onApply={preferences.applyTemplate}
        />
      )}

      <PassphraseDialog
        isOpen={passphrase.required}
        onSubmit={passphrase.submit}
        onCancel={passphrase.cancel}
        hostInfo={dialogHost(host)}
        backgroundColor="var(--tmx-content)"
      />

      <TOTPDialog
        isOpen={totp.required}
        prompt={totp.prompt}
        onSubmit={totp.submit}
        onCancel={totp.cancel}
        backgroundColor="var(--tmx-content)"
      />
    </div>
  );
}

export function HostMetricsTab(props: HostMetricsProps): React.ReactElement {
  return (
    <ConnectionLogProvider>
      <HostMetricsInner {...props} />
    </ConnectionLogProvider>
  );
}
