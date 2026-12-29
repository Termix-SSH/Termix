import { useEffect, useState } from "react";
import { BroadcastIcon } from "@/components/icons";
import { usePluginApi, useTranslation } from "@/app-api";
import { registerWidget } from "./WidgetRegistry";
import type { PingStatusConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";
import { runVisibleInterval } from "@/lib/visible-interval";
import { StatusDot } from "@/components/status";

import { kit } from "@/components/kit-looks";
interface PingResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
}

function PingDot({ ok, pending }: { ok: boolean | null; pending: boolean }) {
  return <StatusDot tone={pending ? "idle" : ok ? "ok" : "bad"} />;
}

function PingStatusWidget({
  widget,
  config,
}: WidgetComponentProps<PingStatusConfig>) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const { urls, refreshInterval, showLatency } = config;
  const [results, setResults] = useState<Record<string, PingResult | null>>({});
  const [pending, setPending] = useState<Record<string, boolean>>({});

  const interval = Math.max(10, refreshInterval || 30);

  const urlsKey = JSON.stringify(urls);

  useEffect(() => {
    const list = JSON.parse(urlsKey) as typeof urls;
    const fetchAll = async () => {
      if (list.length === 0) return;
      const newPending: Record<string, boolean> = {};
      list.forEach((u) => {
        newPending[u.url] = true;
      });
      setPending(newPending);

      await Promise.all(
        list.map(async (u) => {
          try {
            const res = await api.get("/ping", { params: { url: u.url } });
            const r = res.data as PingResult;
            setResults((prev) => ({ ...prev, [u.url]: r }));
          } catch {
            setResults((prev) => ({
              ...prev,
              [u.url]: { ok: false, statusCode: null, latencyMs: 0 },
            }));
          } finally {
            setPending((prev) => ({ ...prev, [u.url]: false }));
          }
        }),
      );
    };
    fetchAll();
    return runVisibleInterval(() => {
      void fetchAll();
    }, interval * 1000);
  }, [api, urlsKey, interval]);

  if (urls.length === 0) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.noPingUrls")}
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle
        title={widget.title || t("homepage.widgetPingStatusName")}
        icon={<BroadcastIcon size={12} />}
      />
      <div className="flex-1 overflow-auto">
        {urls.map((u) => {
          const r = results[u.url];
          const isPending = pending[u.url] ?? false;
          return (
            <div
              key={u.url}
              className={`flex items-center gap-2 px-2 py-1 ${kit.lineBottom}`}
            >
              <PingDot ok={r?.ok ?? null} pending={isPending} />
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-small font-strong text-fg truncate">
                  {u.label || u.url}
                </span>
                {r && (
                  <span className="text-small text-fg-dim">
                    {r.statusCode ?? (r.ok ? "OK" : "ERR")}
                  </span>
                )}
              </div>
              {showLatency && r && r.latencyMs > 0 && (
                <span className="text-small text-fg-dim shrink-0 tabular-nums">
                  {r.latencyMs}ms
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

registerWidget<PingStatusConfig>({
  id: "ping_status",
  name: "Ping Status",
  description: "Check if URLs or services are reachable",
  category: "monitoring",
  icon: <BroadcastIcon size={16} />,
  defaultConfig: { urls: [], refreshInterval: 30, showLatency: true },
  defaultSize: { w: GRID_SIZE * 9, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 2 },
  component: PingStatusWidget,
});
