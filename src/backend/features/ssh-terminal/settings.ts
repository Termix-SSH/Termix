import {
  normalizeTouchInputSettings,
  type TouchInputSettings,
} from "../../../types/ssh-terminal/touch-input-settings.js";
import {
  resolveTerminalImageStorageSettings,
  TERMINAL_IMAGE_STORAGE_KEYS,
  type TerminalImageStorageSettings,
} from "./images/image-storage-settings.js";
import { DEFAULT_TIMEOUT_MINUTES } from "./session-manager.js";
import {
  readUserSettings,
  type TerminalUserSettings,
} from "../../../types/ssh-terminal/terminal-settings.js";
import type { FeatureContext } from "../types.js";

/**
 * Admin setting keys, as declared in manifest.json. The image storage fields
 * have no default on purpose: an unset field falls through to the old
 * TERMIX_IMAGE_* environment variables, the way the settings table did.
 */
export const ADMIN_KEYS = {
  sessionTimeoutMinutes: "sessionTimeoutMinutes",
  sessionPersistence: "sessionPersistence",
  commandHistoryEnabled: "commandHistoryEnabled",
  touchInput: "touchInput",
  imageStorageMode: "imageStorageMode",
  imageLocalDir: "imageLocalDir",
  imageHostPath: "imageHostPath",
  imageTtlMs: "imageTtlMs",
  imageMaxCount: "imageMaxCount",
  imageMaxBytes: "imageMaxBytes",
  x11Display: "x11Display",
} as const;

export const USER_KEYS = {
  pauseHistory: "pauseHistory",
  /** The old entries were checked for secrets, or the user kept them. */
  historyChecked: "historyChecked",
} as const;

export const HOST_KEYS = {
  enableTerminal: "enableTerminal",
  enableTerminalToolbar: "enableTerminalToolbar",
  terminalToolbarPosition: "terminalToolbarPosition",
  terminalToolbarStartState: "terminalToolbarStartState",
  terminalToolbarDisplay: "terminalToolbarDisplay",
  terminalToolbarShowStatus: "terminalToolbarShowStatus",
  terminalToolbarFade: "terminalToolbarFade",
  enableCommandHistory: "enableCommandHistory",
  autoTmux: "autoTmux",
  autoTmuxAskWhenOne: "autoTmuxAskWhenOne",
  forwardX11: "forwardX11",
  shellIntegration: "shellIntegration",
  programNotifications: "programNotifications",
  cloudflareTunnelEnabled: "cloudflareTunnelEnabled",
  cloudflareTunnelHostname: "cloudflareTunnelHostname",
  cloudflareTunnelPort: "cloudflareTunnelPort",
  cloudflareTunnelClientId: "cloudflareTunnelClientId",
  cloudflareTunnelClientSecret: "cloudflareTunnelClientSecret",
} as const;

/** User settings a browser kept locally, moved to the account once. */
export const MOVABLE_USER_KEYS = [
  "commandAutocomplete",
  "rightClickAction",
  "ctrlVPaste",
  "copyOnSelect",
] as const;

const IMAGE_FIELD_BY_LEGACY_KEY: Record<string, string> = {
  [TERMINAL_IMAGE_STORAGE_KEYS.mode]: ADMIN_KEYS.imageStorageMode,
  [TERMINAL_IMAGE_STORAGE_KEYS.localDir]: ADMIN_KEYS.imageLocalDir,
  [TERMINAL_IMAGE_STORAGE_KEYS.hostPath]: ADMIN_KEYS.imageHostPath,
  [TERMINAL_IMAGE_STORAGE_KEYS.ttlMs]: ADMIN_KEYS.imageTtlMs,
  [TERMINAL_IMAGE_STORAGE_KEYS.maxCount]: ADMIN_KEYS.imageMaxCount,
  [TERMINAL_IMAGE_STORAGE_KEYS.maxBytes]: ADMIN_KEYS.imageMaxBytes,
};

export async function readImageStorageSettings(
  ctx: FeatureContext,
): Promise<TerminalImageStorageSettings> {
  return resolveTerminalImageStorageSettings(
    {
      get: async (legacyKey) => {
        const field = IMAGE_FIELD_BY_LEGACY_KEY[legacyKey];
        if (!field) return null;
        const value = await ctx.settings.get(field);
        if (value === undefined || value === null || value === "") return null;
        return String(value);
      },
      warn: (message) => ctx.log.warn(message),
    },
    await imageEnv(ctx),
  );
}

/**
 * A plugin process has no DATA_DIR of core's, so the default image folder
 * goes in the plugin's own data folder there.
 */
async function imageEnv(ctx: FeatureContext): Promise<NodeJS.ProcessEnv> {
  if (process.env.DATA_DIR) return process.env;
  try {
    return { ...process.env, DATA_DIR: await ctx.files.dataDir() };
  } catch {
    return process.env;
  }
}

interface ClientSettings {
  sessionTimeoutMinutes: number;
  sessionPersistence: boolean;
  commandHistoryEnabled: boolean;
  touchInput: TouchInputSettings;
  /** The caller's own terminal settings. */
  user: TerminalUserSettings;
}

/** What every signed-in user's terminal needs, whether or not they are an admin. */
export async function readClientSettings(
  ctx: FeatureContext,
): Promise<ClientSettings> {
  const all = await ctx.settings.getAll("admin");
  const timeout = Number(all[ADMIN_KEYS.sessionTimeoutMinutes]);
  let touch: unknown = all[ADMIN_KEYS.touchInput];
  if (typeof touch === "string") {
    try {
      touch = JSON.parse(touch);
    } catch {
      touch = null;
    }
  }
  const actor = ctx.currentActor();
  const user = actor ? await ctx.settings.getAll("user", actor) : {};
  return {
    sessionTimeoutMinutes:
      Number.isFinite(timeout) && timeout > 0
        ? timeout
        : DEFAULT_TIMEOUT_MINUTES,
    sessionPersistence: all[ADMIN_KEYS.sessionPersistence] !== false,
    commandHistoryEnabled: all[ADMIN_KEYS.commandHistoryEnabled] !== false,
    touchInput: normalizeTouchInputSettings(touch),
    user: readUserSettings(user),
  };
}
