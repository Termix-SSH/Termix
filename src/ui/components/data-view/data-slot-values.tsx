import { useActionSlot } from "@/hooks/use-action-slot";
import {
  getActionOwner,
  getActionSlot,
  invokeAction,
  type SlotContribution,
} from "@/shell/action-registry";
import {
  parseDataValue,
  type DataValue,
} from "@/components/data-view/data-value";
import type { ShownValue } from "@/components/data-view/data-source";
import { useCallback, useRef, useState, type ReactNode } from "react";

type Values = Record<string, DataValue[] | null>;

export type DataContribution = SlotContribution & {
  value: NonNullable<SlotContribution["value"]>;
};

/** Keeps one object while its JSON stays the same, so reporters don't churn. */
export function useStable<T>(value: T): T {
  const ref = useRef<{ json: string; value: T } | null>(null);
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return value;
  }
  if (!ref.current || ref.current.json !== json) ref.current = { json, value };
  return ref.current.value;
}

/** One stable report callback per contribution id. */
function useReports(): [
  Values,
  (id: string) => (v: DataValue[] | null) => void,
] {
  const [values, setValues] = useState<Values>({});
  const reports = useRef(new Map<string, (v: DataValue[] | null) => void>());
  const reportFor = useCallback((id: string) => {
    let report = reports.current.get(id);
    if (!report) {
      report = (value) =>
        setValues((current) => {
          const before = current[id] ?? null;
          if (JSON.stringify(before) === JSON.stringify(value)) return current;
          return { ...current, [id]: value };
        });
      reports.current.set(id, report);
    }
    return report;
  }, []);
  return [values, reportFor];
}

/** Runs a value's action only when it belongs to the plugin that sent it. */
export function runOwnAction(
  pluginId: string | undefined,
  actionId: string,
  args: unknown[],
): void {
  if (!pluginId || getActionOwner(actionId) !== pluginId) {
    console.warn(`[data] ${pluginId ?? "?"} can't run "${actionId}"`);
    return;
  }
  invokeAction(actionId, ...args).catch((error) =>
    console.error(`[data] ${actionId} failed`, error),
  );
}

/**
 * Runs every data contribution's hook for one row and collects the checked
 * values. `reporters` must be rendered for the hooks to run.
 */
export function useDataSlotValues(
  slotId: string,
  rowKey: string | number,
  context: Record<string, unknown> | undefined,
  when?: Record<string, unknown>,
): {
  reporters: ReactNode;
  shown: ShownValue[];
  legacy: SlotContribution[];
  context: Record<string, unknown>;
} {
  const contributions = useActionSlot(slotId, when ?? context);
  const data = contributions.filter(
    (item): item is DataContribution => item.kind === "data" && !!item.value,
  );
  const legacy = contributions.filter(
    (item) => item.kind === "component" && item.component,
  );
  const [values, reportFor] = useReports();
  const row = String(rowKey);
  const shapes = getActionSlot(slotId)?.shapes;
  const stableContext = useStable(context ?? {});

  const shown = data.flatMap((item) => {
    const parts = parseDataValue(values[item.actionId], shapes);
    return parts
      ? [{ actionId: item.actionId, pluginId: item.pluginId, parts }]
      : [];
  });

  const reporters = data.map((item) => {
    const Reporter = item.value;
    return (
      <Reporter
        key={item.actionId}
        context={stableContext}
        rowKey={row}
        report={reportFor(item.actionId)}
      />
    );
  });

  return { reporters, shown, legacy, context: stableContext };
}
