import { createHash } from "node:crypto";
import type { PluginContext } from "../../plugins/sdk/backend.js";

const MAX_DEVICES = 30;
// Only rewrite a known device's last seen time this often.
const TOUCH_MS = 60 * 60 * 1000;
export const DEVICES_PREFIX = "devices:";

export interface LoginEventDetails {
  username?: string;
  ipAddress?: string;
  deviceType?: string;
  deviceInfo?: string;
}

interface KnownDevice {
  key: string;
  firstSeen: string;
  lastSeen: string;
}

/** A device is the app type plus browser and system, never the address. */
export function deviceKey(details: LoginEventDetails): string {
  return createHash("sha256")
    .update(`${details.deviceType ?? ""}|${details.deviceInfo ?? ""}`)
    .digest("hex");
}

const storeKey = (userId: string) => `${DEVICES_PREFIX}${userId}`;

function readDevices(value: unknown): KnownDevice[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is KnownDevice =>
          !!item &&
          typeof item.key === "string" &&
          typeof item.firstSeen === "string" &&
          typeof item.lastSeen === "string",
      )
    : [];
}

/**
 * Remembers the device a user signed in from, and tells them when it is new.
 * The first sign in only records, so nobody gets a notice for the device they
 * always use.
 */
export async function noteLogin(
  ctx: Pick<PluginContext, "kv" | "settings"> & {
    notify: Pick<PluginContext["notify"], "send">;
  },
  userId: string,
  details: LoginEventDetails,
  now = new Date(),
): Promise<"new" | "known" | "first"> {
  const key = deviceKey(details);
  const devices = readDevices(await ctx.kv.get(storeKey(userId)));
  const known = devices.find((device) => device.key === key);

  if (known) {
    if (now.getTime() - Date.parse(known.lastSeen) > TOUCH_MS) {
      known.lastSeen = now.toISOString();
      await ctx.kv.set(storeKey(userId), devices);
    }
    return "known";
  }

  const first = devices.length === 0;
  const seen = now.toISOString();
  const next = [{ key, firstSeen: seen, lastSeen: seen }, ...devices]
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, MAX_DEVICES);
  await ctx.kv.set(storeKey(userId), next);
  if (first) return "first";

  const wanted = await ctx.settings.getUser<boolean>(userId, "newDeviceNotice");
  if (wanted !== false) {
    await ctx.notify.send({
      title: "New sign in to your account",
      body: `Someone signed in as ${details.username ?? "you"} from a device not seen before: ${
        details.deviceInfo || details.deviceType || "unknown device"
      }, address ${details.ipAddress || "unknown"}. If this was not you, change your password and sign out your other sessions.`,
      severity: "warning",
      category: "login-security.new_device",
      audience: { userId },
    });
  }
  return "new";
}
