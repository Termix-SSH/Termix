import { formatTime } from "@/lib/format";
import React from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ActionRow, Pane } from "@/components/pane";
import { StatusDot } from "@/components/status";
import { Table } from "@/components/table";

export interface StackEvent {
  id: number;
  time: number;
  level: "info" | "success" | "error";
  title: string;
  output?: string;
}

const TONE = { info: "idle", success: "ok", error: "bad" } as const;

/** What happened to a stack while it was open. A row opens its output. */
export function StackEvents({
  events,
  onClear,
}: {
  events: StackEvent[];
  onClear: () => void;
}): React.ReactElement {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState<number | null>(null);
  const shown = events.find((event) => event.id === open && event.output);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ActionRow
        end={
          <Button disabled={events.length === 0} onClick={onClear}>
            {t("docker.stacks.clearEvents")}
          </Button>
        }
      >
        <span className="truncate text-normal text-fg-dim">
          {t("docker.stacks.eventsHint")}
        </span>
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        <Table
          label={t("docker.stacks.events")}
          rows={events}
          rowKey={(event) => String(event.id)}
          openOnClick
          onRowOpen={(event) =>
            setOpen((current) => (current === event.id ? null : event.id))
          }
          columns={[
            {
              id: "title",
              header: t("docker.stacks.events"),
              width: 420,
              cell: (event) => (
                <span className="flex min-w-0 items-center gap-2">
                  <StatusDot tone={TONE[event.level]} />
                  <span className="truncate">{event.title}</span>
                </span>
              ),
            },
            {
              id: "time",
              header: t("docker.stacks.time"),
              mono: true,
              dim: true,
              cell: (event) => formatTime(event.time, { seconds: true }),
            },
          ]}
          state={<EmptyState title={t("docker.stacks.noEvents")} />}
        />
      </Pane>
      {shown && (
        <Pane edge="top" className="h-1/3 shrink-0 overflow-auto">
          <pre
            translate="no"
            className="whitespace-pre-wrap break-all p-3 font-mono text-small text-fg"
          >
            {shown.output}
          </pre>
        </Pane>
      )}
    </div>
  );
}
