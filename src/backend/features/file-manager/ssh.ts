import type { FeatureSsh } from "../ssh.js";

let current: FeatureSsh | null = null;

/** Set in activate, cleared on deactivate. */
export function setPluginSsh(ssh: FeatureSsh | null): void {
  current = ssh;
}

export function pluginSsh(): FeatureSsh {
  if (!current) throw new Error("The plugin is not active");
  return current;
}
