import {
  useHosts,
  useTranslation,
  type PluginHostRecord,
  type StandaloneViewProps,
} from "@/app-api";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { EmptyState } from "@/components/empty-state";
import { FormRow } from "@/components/form-row";
import { FullScreenAppWrapper } from "@/components/FullScreenAppWrapper";
import { ArrowSwitchIcon } from "@/components/icons";
import { ToolbarSelect } from "@/components/panel-layout";
import { WidgetTitle } from "@/lib/widget-title";
import { hostTunnelsEnabled } from "./host-tunnels";
import { TunnelsScreen } from "./TunnelsScreen";

/** The `?view=tunnel` full-screen page for one host. */
export function TunnelStandalone({ hostId }: StandaloneViewProps) {
  const { t } = useTranslation();
  return (
    <FullScreenAppWrapper hostId={hostId}>
      {(hostConfig, phase) => {
        if (phase === "loading") {
          return (
            <div className="relative h-full w-full">
              <ConnectionScreen
                status="connecting"
                message={t("hosts.loadingHost")}
              />
            </div>
          );
        }
        if (!hostConfig) {
          return (
            <div className="relative h-full w-full">
              <ConnectionScreen
                status="error"
                unavailable={{ title: t("hosts.hostNotFound") }}
              />
            </div>
          );
        }
        const host = {
          ...hostConfig,
          id: String(hostConfig.id),
        } as unknown as PluginHostRecord;
        return <TunnelsScreen host={host} />;
      }}
    </FullScreenAppWrapper>
  );
}

/**
 * The old desktop "Forwarding" panel. The desktop app's tunnels now sit in
 * the Tunnels table, so saved layouts that still hold it show that table.
 */
export function PortForwardingPanel() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TunnelsScreen />
    </div>
  );
}

interface TunnelWidgetConfig {
  hostId: number;
}

/** Homepage widget: the tunnels of one host. */
export function TunnelWidget({
  widget,
  config,
}: {
  widget: { title?: string | null };
  config: TunnelWidgetConfig;
}) {
  const { t } = useTranslation();
  const { hosts, loaded } = useHosts();

  const placeholder = (text: string) => (
    <EmptyState icon={ArrowSwitchIcon} title={text} />
  );

  if (!config.hostId) return placeholder(t("common.noHostConfigured"));
  if (!loaded) return placeholder(t("common.loading"));

  const host = hosts.find(
    (candidate) =>
      String(candidate.id) === String(config.hostId) &&
      hostTunnelsEnabled(candidate),
  );
  if (!host) return placeholder(t("common.noHostConfigured"));

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <WidgetTitle title={widget.title} icon={<ArrowSwitchIcon size={11} />} />
      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <TunnelsScreen host={host} />
      </div>
    </div>
  );
}

const NO_HOST = "0";

/** The widget's edit form: pick a host with tunnels on. */
export function TunnelWidgetEditForm({
  config,
  onChange,
}: {
  config: TunnelWidgetConfig;
  onChange: (config: TunnelWidgetConfig) => void;
}) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const options = hosts.filter(
    (host) => host.enableSsh !== false && hostTunnelsEnabled(host),
  );

  return (
    <FormRow label={t("common.host")}>
      <ToolbarSelect
        label={t("common.host")}
        value={config.hostId ? String(config.hostId) : NO_HOST}
        onChange={(next) => onChange({ ...config, hostId: Number(next) })}
        options={[
          { value: NO_HOST, label: t("common.selectHost") },
          ...options.map((host) => ({
            value: String(host.id),
            label: host.name || host.ip,
          })),
        ]}
      />
    </FormRow>
  );
}
