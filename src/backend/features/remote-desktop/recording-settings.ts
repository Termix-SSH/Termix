/**
 * Tells guacd to record. Where and under what name is never the host's to
 * choose. What it leaves out is, unless an admin requires recording.
 */
export function withRecordingSettings(
  guacConfig: Record<string, unknown>,
  dir: string,
  name: string,
  policy: { required: boolean; typedKeys: boolean },
): Record<string, unknown> {
  return {
    ...guacConfig,
    "recording-path": dir,
    "recording-name": name,
    "create-recording-path": true,
    "recording-include-keys": policy.typedKeys,
    ...(policy.required
      ? { "recording-exclude-output": false, "recording-exclude-mouse": false }
      : {}),
  };
}
