import { useExtensions, useTabs, type PluginHostRecord } from "@/app-api";
import { isElectron } from "@/lib/electron";
import { directWebUrl, webListener, type WebScheme } from "./web-open";
import { useWebSchemes } from "./use-web-schemes";
import { tunnelTitle, type TunnelRow } from "./tunnel-model";
import type { TunnelRows } from "./use-tunnel-rows";

/** What the Web pages feature offers for a port that can't be reached. */
type OpenWeb = (
  host: PluginHostRecord,
  page: { name: string; label: string; scheme: WebScheme; port: number },
  shell: ReturnType<typeof useTabs>,
) => void;

export interface WebWays {
  direct: (() => void) | null;
  through: (() => void) | null;
}

/** How to open a tunnel's web page: straight, and through Termix. */
export function useWebWays(
  { rows, statusOf, endsOf }: TunnelRows,
  hosts: PluginHostRecord[],
) {
  const shellTabs = useTabs();
  const openWeb = useExtensions("tunnels.openWeb")[0] as unknown as
    { open: OpenWeb } | undefined;
  const listeners = new Map(
    rows
      .filter((row) => statusOf(row) === "CONNECTED")
      .flatMap((row) => {
        const listener = webListener(row, hosts);
        return listener ? [[row.key, listener] as const] : [];
      }),
  );
  const schemes = useWebSchemes(rows.filter((row) => listeners.has(row.key)));
  // A desktop app is the server its server tunnels run on.
  const serverName = isElectron() ? "localhost" : window.location.hostname;

  return (row: TunnelRow): WebWays => {
    const listener = listeners.get(row.key);
    const scheme = schemes[row.key];
    if (!listener || !scheme) return { direct: null, through: null };
    const url = directWebUrl(listener, scheme, serverName);
    const { host } = listener;
    return {
      direct: url
        ? () => window.open(url, "_blank", "noopener,noreferrer")
        : null,
      through:
        openWeb && host && row.place === "server"
          ? () =>
              openWeb.open(
                host,
                {
                  name: row.key,
                  label: tunnelTitle(row.tunnel, endsOf(row)),
                  scheme,
                  port: listener.port,
                },
                shellTabs,
              )
          : null,
    };
  };
}
