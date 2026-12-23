import { createCurrentPluginSettingsRepository } from "../../database/repositories/factory.js";
import { getSetting } from "../../plugins/settings.js";
import { manifest } from "./manifest.js";

export const AUDIT_PERMISSION = "session-recording.audit";
export const HOST_SWITCH = "enableSessionRecording";

// The Privileged Access plugin's own switch on a host. It is still a plugin.
const PRIVILEGED = { plugin: "privileged-access", key: "privileged" }; // plugin-id-ok: reads the mark a saved "privileged hosts" choice needs

export interface RecordingPolicy {
  /** Record from the start. */
  on: boolean;
  /** An admin requires it: it can't be stopped, and no recording, no session. */
  required: boolean;
  /** Keep what is typed. It can hold passwords, so it is its own choice. */
  typedKeys: boolean;
}

/** What to tell someone whose session can't be recorded. */
export const REQUIRED_CODE = "RECORDING_REQUIRED";
export const REQUIRED_MESSAGE =
  "An admin requires recording, and this session can't be recorded";

export class RecordingRequiredError extends Error {
  readonly code = REQUIRED_CODE;
  constructor(message = REQUIRED_MESSAGE) {
    super(message);
  }
}

export function adminSetting<T>(key: string): Promise<T | undefined> {
  return getSetting(manifest, "admin", null, key) as Promise<T | undefined>;
}

export function hostSetting<T>(
  hostId: number,
  key: string,
): Promise<T | undefined> {
  return getSetting(manifest, "host", String(hostId), key) as Promise<
    T | undefined
  >;
}

async function isPrivileged(hostId: number): Promise<boolean> {
  const row = await createCurrentPluginSettingsRepository().get(
    PRIVILEGED.plugin,
    "host",
    String(hostId),
    PRIVILEGED.key,
  );
  return row?.value === "true";
}

/**
 * What applies to a session. Throws when the settings can't be read, and a
 * caller refuses the session then: it may be one that has to be recorded.
 *
 * savedKeys is a remote desktop host's own recording-include-keys, which
 * keeps applying.
 */
export async function recordingPolicy(
  hostId: number | null,
  savedKeys?: unknown,
): Promise<RecordingPolicy> {
  const mode = await adminSetting<string>("forceRecording");
  const required =
    mode === "all" ||
    (mode === "privileged" && hostId !== null && (await isPrivileged(hostId)));
  const on =
    required ||
    (await adminSetting<boolean>("recordAllHosts")) === true ||
    (hostId !== null &&
      (await hostSetting<boolean>(hostId, HOST_SWITCH)) === true);
  const hostKeys =
    savedKeys !== undefined && savedKeys !== null && savedKeys !== ""
      ? savedKeys === true || savedKeys === "true"
      : hostId !== null &&
        (await hostSetting<boolean>(hostId, "recordTypedKeys")) === true;
  return {
    on,
    required,
    typedKeys:
      hostKeys || (await adminSetting<boolean>("recordTypedKeys")) === true,
  };
}

/** A plugin that was off must not start recording once it is built in. */
export async function forgetSavedSwitches(): Promise<void> {
  const settings = createCurrentPluginSettingsRepository();
  await settings.delete(manifest.id, "admin", null, "forceRecording");
  for (const row of await settings.listByKey(
    manifest.id,
    "host",
    HOST_SWITCH,
  )) {
    await settings.delete(manifest.id, "host", row.scopeId, HOST_SWITCH);
  }
}
