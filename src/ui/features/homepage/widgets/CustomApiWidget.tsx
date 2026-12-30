import { useEffect, useState } from "react";
import { CodeIcon } from "@/components/icons";
import { usePluginApi, useTranslation } from "@/app-api";
import { registerWidget } from "./WidgetRegistry";
import type { CustomApiConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";
import { runVisibleInterval } from "@/lib/visible-interval";
import { LoadingState } from "@/components/loading-state";

import { widgetErrorKey } from "./widget-error.js";
import { kit } from "@/components/kit-looks";
import { tokenColor } from "@/theme/token-color";
function resolvePath(obj: unknown, path: string): unknown {
  return path.split(".").reduce((acc: unknown, key) => {
    if (acc && typeof acc === "object")
      return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

function resolveArray(
  obj: unknown,
  path: string | undefined,
): unknown[] | null {
  if (!path) {
    if (Array.isArray(obj)) return obj as unknown[];
    return null;
  }
  const val = resolvePath(obj, path);
  return Array.isArray(val) ? (val as unknown[]) : null;
}

function CustomApiWidget({
  widget,
  config,
}: WidgetComponentProps<CustomApiConfig>) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const {
    url,
    displayField,
    label,
    unit,
    refreshInterval,
    displayMode,
    jsonPath,
  } = config;
  const [data, setData] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const interval = Math.max(10, refreshInterval || 60);

  useEffect(() => {
    const fetchData = async () => {
      if (!url) return;
      try {
        const res = await api.get("/proxy", { params: { url, ttl: interval } });
        setData(res.data);
        setError(null);
      } catch (failure) {
        setError(widgetErrorKey(failure, "homepage.customApiError"));
      } finally {
        setLoading(false);
      }
    };
    fetchData();
    return runVisibleInterval(() => {
      void fetchData();
    }, interval * 1000);
  }, [api, url, interval]);

  const accent = tokenColor("accent");

  if (!url) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.customApiNoUrl")}
      </div>
    );
  }
  if (loading) {
    return <LoadingState compact label={t("common.loading")} />;
  }
  if (error) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-error p-3 text-center">
        {t(error)}
      </div>
    );
  }

  const titleBar = (
    <WidgetTitle title={widget.title} icon={<CodeIcon size={12} />} />
  );

  if (displayMode === "value") {
    const val = displayField ? resolvePath(data, displayField) : data;
    const display =
      typeof val === "object" ? JSON.stringify(val) : String(val ?? "-");
    return (
      <div className="flex flex-col w-full h-full overflow-hidden">
        {titleBar}
        <div className="flex flex-col items-center justify-center flex-1 gap-1 p-2">
          {label && <span className="text-small text-fg-dim">{label}</span>}
          <span
            className="text-title font-strong tabular-nums"
            style={{ color: accent }}
          >
            {display}
          </span>
          {unit && <span className="text-small text-fg-dim">{unit}</span>}
        </div>
      </div>
    );
  }

  if (displayMode === "table") {
    const arr = resolveArray(data, jsonPath);
    if (!arr) {
      return (
        <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
          {t("homepage.customApiNotArray")}
        </div>
      );
    }
    return (
      <div className="flex flex-col w-full h-full overflow-hidden">
        {titleBar}
        <div className="flex-1 overflow-auto p-2">
          <table className="w-full text-small">
            <tbody>
              {arr.slice(0, 50).map((row, i) => {
                if (typeof row !== "object" || row === null) {
                  return (
                    <tr key={i}>
                      <td className="py-0 pe-2 text-fg">{String(row)}</td>
                    </tr>
                  );
                }
                return (
                  <tr key={i} className={kit.lineBottom}>
                    {Object.entries(row as Record<string, unknown>)
                      .slice(0, 4)
                      .map(([k, v]) => (
                        <td key={k} className="py-0 pe-2">
                          <span className="text-fg-dim">{k}: </span>
                          <span className="text-fg">{String(v ?? "")}</span>
                        </td>
                      ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // json mode
  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      {titleBar}
      <div className="flex-1 overflow-auto p-2">
        <pre
          translate="no"
          className="text-small text-fg whitespace-pre-wrap break-all font-mono"
        >
          {JSON.stringify(data, null, 2)}
        </pre>
      </div>
    </div>
  );
}

registerWidget<CustomApiConfig>({
  id: "custom_api",
  name: "Custom API",
  description: "Fetch and display data from any JSON API",
  category: "info",
  icon: <CodeIcon size={16} />,
  defaultConfig: { url: "", refreshInterval: 60, displayMode: "value" },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 4, h: GRID_SIZE * 3 },
  component: CustomApiWidget,
});
