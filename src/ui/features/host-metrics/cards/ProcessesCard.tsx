import { useCardSettings } from "../card-settings";
import { useMemo, useState } from "react";
import { MetricCard } from "@/components/metric-card";
import { SearchBox } from "@/components/search-box";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { CpuIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { type ProcSort, viewProcesses } from "../process-view";

import { kit } from "@/components/kit-looks";
export function ProcessesCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const procs = metrics?.processes;
  const top = procs?.top;
  const [sort, setSort] = useState<ProcSort>("cpu");
  const [query, setQuery] = useState("");
  const [tree, setTree] = useState(false);
  const rows = useMemo(
    () => viewProcesses(top ?? [], sort, query, tree),
    [top, sort, query, tree],
  );
  const head = (s: ProcSort, text: string, right = false) => (
    <th
      scope="col"
      aria-sort={sort !== s ? "none" : s === "pid" ? "ascending" : "descending"}
      className={right ? "text-right" : "text-left"}
    >
      <button
        type="button"
        onClick={() => setSort(s)}
        className={"font-strong " + (sort === s ? "text-link" : "")}
      >
        {text}
      </button>
    </th>
  );

  return (
    <MetricCard
      title={t("hostMetrics.processes")}
      icon={<CpuIcon className="size-icon" />}
      scroll
    >
      {settings.showDetails !== false && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
          {procs?.total != null && (
            <span>
              <span className="font-strong text-fg">{procs.total}</span>{" "}
              <span className="text-fg-dim">
                {t("hostMetrics.processesTotal")}
              </span>
            </span>
          )}
          {procs?.running != null && (
            <span>
              <span className="font-strong text-link">{procs.running}</span>{" "}
              <span className="text-fg-dim">
                {t("hostMetrics.processesRunning")}
              </span>
            </span>
          )}
          {metrics?.cpu?.load && (
            <span className="text-fg-dim">
              {t("hostMetrics.processesLoad")}{" "}
              <span className="font-mono text-fg">
                {metrics.cpu.load.map((l) => l.toFixed(2)).join(" ")}
              </span>
            </span>
          )}
          {metrics?.uptime?.formatted && (
            <span className="font-mono text-fg-dim">
              {metrics.uptime.formatted}
            </span>
          )}
        </div>
      )}
      <div className="mb-2 flex items-center gap-1">
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t("hostMetrics.processesSearch")}
          className="min-w-0 flex-1"
        />
        <button
          type="button"
          aria-pressed={tree}
          onClick={() => setTree((v) => !v)}
          className={
            `h-control shrink-0 px-2 text-small font-strong ${kit.lineBox} ` +
            (tree ? "text-link" : "text-fg-dim")
          }
        >
          {t("hostMetrics.processesTree")}
        </button>
      </div>
      {!top || top.length === 0 ? (
        <span className="text-small text-fg-dim">
          {t("hostMetrics.noProcessesFound")}
        </span>
      ) : rows.length === 0 ? (
        <span className="text-small text-fg-dim">
          {t("hostMetrics.processesNoMatch")}
        </span>
      ) : (
        <table className="w-full table-fixed font-mono text-small">
          <thead className={`text-small text-fg-dim ${kit.lineBottom}`}>
            <tr>
              {head("pid", "PID")}
              <th scope="col" className="w-6 text-left">
                S
              </th>
              {head("cpu", "CPU%", true)}
              {head("mem", "MEM%", true)}
              <th scope="col" className="w-1/2 pl-2 text-left font-strong">
                {t("hostMetrics.processesCommand")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ proc: p, depth }) => (
              <tr key={p.pid}>
                <td className="text-fg-dim">{p.pid}</td>
                <td className={p.state === "R" ? "text-link" : "text-fg-dim"}>
                  {p.state ?? ""}
                </td>
                <td className="text-right">{p.cpu}</td>
                <td className="text-right">{p.mem}</td>
                <td
                  className="truncate"
                  style={{ paddingLeft: 8 + depth * 10 }}
                >
                  {p.command}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </MetricCard>
  );
}
