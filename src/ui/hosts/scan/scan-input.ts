import type { ScanRow } from "@/types/host-scan";

export const parsePorts = (text: string) =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
/** A machine can be added when it speaks something Termix connects with. */
export const canAdd = (row: ScanRow) =>
  !row.saved && row.ports.some((port) => port.protocol);
