import React from "react";
import { Download, Radio, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  PanelSearch,
  ToolbarBand,
  ToolbarSelect,
} from "@/components/panel-layout";
import { cn } from "@/lib/utils";
import { getErrorMessage } from "../error-message";
import { useDockerApi } from "../docker-api";

interface StackLogsProps {
  sessionId: string;
  name: string;
  services: string[];
  initialService?: string;
}

const TAILS = [100, 500, 1000, 3000];

// Radix selects need a value, so "all services" gets its own.
const ALL = "__all";

export function StackLogs({
  sessionId,
  name,
  services,
  initialService = "",
}: StackLogsProps): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [service, setService] = React.useState(initialService);
  const [tail, setTail] = React.useState(500);
  const [follow, setFollow] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [logs, setLogs] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const boxRef = React.useRef<HTMLPreElement>(null);
  const stickRef = React.useRef(true);

  React.useEffect(() => setService(initialService), [initialService]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const result = await docker.stackLogs(sessionId, name, {
        service: service || undefined,
        tail,
      });
      setLogs(result.logs);
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.logsFailed")));
    } finally {
      setLoading(false);
    }
  }, [docker, sessionId, name, service, tail, t]);

  React.useEffect(() => {
    void load();
    if (!follow) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load, follow]);

  const visible = React.useMemo(() => {
    if (!search) return logs;
    const needle = search.toLowerCase();
    return logs
      .split("\n")
      .filter((line) => line.toLowerCase().includes(needle))
      .join("\n");
  }, [logs, search]);

  React.useEffect(() => {
    const box = boxRef.current;
    if (box && stickRef.current) box.scrollTop = box.scrollHeight;
  }, [visible]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([logs], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}${service ? `-${service}` : ""}.log`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ToolbarBand>
        <PanelSearch
          value={search}
          onChange={setSearch}
          placeholder={t("docker.filterLogs")}
        />
        <ToolbarSelect
          value={service || ALL}
          onChange={(next) => setService(next === ALL ? "" : next)}
          label={t("docker.stacks.service")}
          options={[
            { value: ALL, label: t("docker.stacks.allServices") },
            ...services.map((item) => ({ value: item, label: item })),
          ]}
        />
        <ToolbarSelect
          value={String(tail)}
          onChange={(next) => setTail(Number(next))}
          label={t("docker.lines")}
          options={TAILS.map((value) => ({
            value: String(value),
            label: `${value} ${t("docker.lines")}`,
          }))}
        />
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setFollow((value) => !value)}
            title={t("docker.stacks.follow")}
            aria-pressed={follow}
            className={cn(follow && "text-accent-brand")}
          >
            <Radio className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void load()}
            title={t("docker.refresh")}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={download}
            title={t("docker.download")}
          >
            <Download className="size-4" />
          </Button>
        </div>
      </ToolbarBand>
      <pre
        ref={boxRef}
        onScroll={(event) => {
          const box = event.currentTarget;
          stickRef.current =
            box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all bg-background p-3 font-mono text-xs thin-scrollbar"
      >
        {visible || t("docker.stacks.noLogs")}
      </pre>
    </div>
  );
}
