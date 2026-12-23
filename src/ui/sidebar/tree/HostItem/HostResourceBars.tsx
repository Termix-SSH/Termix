import { kit } from "@/components/kit-looks";
import { CpuIcon, MeterIcon } from "@/components/icons";
import { type Host } from "@/types/ui-types";

export function HostResourceBars({ host }: { host: Host }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      {host.cpu != null && host.cpu > 0 && (
        <div className="flex items-center gap-1">
          <CpuIcon className="size-3 shrink-0 text-fg-dim" />
          <div
            className={`w-control h-1 rounded-pill overflow-hidden ${kit.hoverFill}`}
          >
            <div
              className={`h-full rounded-pill ${host.cpu > 80 ? kit.errorFill : host.cpu > 50 ? kit.warnFill : kit.accentFill}`}
              style={{ width: `${host.cpu}%` }}
            />
          </div>
          <span className="text-small tabular-nums text-fg-dim">
            {host.cpu}%
          </span>
        </div>
      )}
      {host.ram != null && host.ram > 0 && (
        <div className="flex items-center gap-1">
          <MeterIcon className="size-3 shrink-0 text-fg-dim" />
          <div
            className={`w-control h-1 rounded-pill overflow-hidden ${kit.hoverFill}`}
          >
            <div
              className={`h-full rounded-pill ${host.ram > 80 ? kit.errorFill : host.ram > 60 ? kit.warnFill : kit.accentFill}`}
              style={{ width: `${host.ram}%` }}
            />
          </div>
          <span className="text-small tabular-nums text-fg-dim">
            {host.ram}%
          </span>
        </div>
      )}
    </div>
  );
}
