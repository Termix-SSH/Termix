import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { ListRow } from "@/components/list";

export interface OpenTerminal {
  id: string;
  kind?: "local";
  label?: string;
  hostName?: string;
  ip?: string;
  username?: string;
  port?: number;
  hostId?: number | null;
}

/** Pick terminals to run in; with none picked a snippet runs in the active one. */
export function TargetTerminals({
  terminals,
  selected,
  onChange,
}: {
  terminals: OpenTerminal[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const { t } = useTranslation();
  if (terminals.length === 0) return null;

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
          {t("targetTerminalsHint")}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange(new Set(terminals.map((item) => item.id)))}
        >
          {t("selectAll")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChange(new Set())}>
          {t("selectNone")}
        </Button>
      </div>
      <div
        role="group"
        aria-label={t("targetTerminals")}
        className="flex max-h-list flex-col overflow-y-auto"
      >
        {terminals.map((terminal) => {
          const checked = selected.has(terminal.id);
          return (
            <ListRow
              key={terminal.id}
              selected={checked}
              onSelect={() => toggle(terminal.id)}
              icon={<Checkbox checked={checked} tabIndex={-1} aria-hidden />}
              title={terminal.label || terminal.hostName || terminal.id}
              detail={terminal.kind === "local" ? undefined : terminal.ip}
            />
          );
        })}
      </div>
    </div>
  );
}
