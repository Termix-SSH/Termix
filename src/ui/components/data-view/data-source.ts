import type { DataValue } from "@/registry/data-value";

/** One contribution's values for a row, as a slot draws them. */
export interface ShownValue {
  actionId: string;
  pluginId?: string;
  parts: DataValue[];
}

interface DataSlotWatch {
  slotId: string;
  rowKey: string;
  context: Record<string, unknown>;
}

/**
 * Where a data slot gets its values inside a plugin frame: the frame can't
 * see other plugins, so it asks the shell, which runs their hooks and sends
 * the values back. Unset in the page.
 */
interface FrameDataSource {
  watch(
    watch: DataSlotWatch,
    onValues: (values: ShownValue[]) => void,
  ): { stop: () => void; action: (actionId: string) => void };
}

const source: FrameDataSource | null = null;

export function getFrameDataSource(): FrameDataSource | null {
  return source;
}
