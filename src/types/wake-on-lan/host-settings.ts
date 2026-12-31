/** The Wake-on-LAN host settings, read the same way by server and UI. */

export const PLUGIN_ID = "wake-on-lan";

export interface WakeHostSettings {
  /** aa:bb:cc:dd:ee:ff, or empty when the host can't be woken. */
  macAddress: string;
  /** Empty means everything on the sender's network. */
  broadcastAddress: string;
  /** Sync id of the SSH host that sends the packet, empty for this server. */
  wakeThrough: string;
  wakeOnConnect: boolean;
  /** UDP port, 9 unless an older version saved another one. */
  port: number;
}

/** Any way of writing a MAC address as aa:bb:cc:dd:ee:ff, null if it is none. */
export function normalizeMac(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (
    !/^[0-9a-f]{2}([-: ]?[0-9a-f]{2}){5}$|^([0-9a-f]{4}\.){2}[0-9a-f]{4}$/i.test(
      text,
    )
  )
    return null;
  const hex = text.replace(/[^0-9a-f]/gi, "").toLowerCase();
  return hex.match(/../g)!.join(":");
}

export function isIpv4(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  );
}

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export function readWakeSettings(
  values: Record<string, unknown> | null | undefined,
): WakeHostSettings {
  const broadcast = text(values?.broadcastAddress);
  const port = Number(values?.port);
  return {
    macAddress: normalizeMac(values?.macAddress) ?? "",
    broadcastAddress: isIpv4(broadcast) ? broadcast : "",
    wakeThrough: text(values?.wakeThrough),
    wakeOnConnect: values?.wakeOnConnect === true,
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 9,
  };
}
