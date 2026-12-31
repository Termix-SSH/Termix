import {
  ProviderBridgeError,
  remoteStatusProvider,
  SnapshotLockProvider,
} from "../provider-bridge.js";
import { SandboxError, plainObject } from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";

export function installHostCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;

  // Host locks: the child reports the locked hosts, core keeps the report.
  endpoint.handle("hosts.locks.provide", ([snapshot]) => {
    if (bridge.lockProvider) {
      throw new SandboxError(
        "ctx.hosts.locks.provide was called twice",
        "SANDBOX_VALUE",
        400,
      );
    }
    const provider = wrapProvider(() => new SnapshotLockProvider(snapshot));
    const remove = bridge.callCtx(
      "hosts.locks.provide",
      provider,
    ) as () => void;
    bridge.lockProvider = provider;
    return () => {
      if (bridge.lockProvider === provider) bridge.lockProvider = null;
      remove();
    };
  });
  endpoint.handle("hosts.locks.update", ([snapshot]) => {
    if (!bridge.lockProvider) {
      throw new SandboxError("No host locks provided", "SANDBOX_HANDLE", 410);
    }
    const provider = bridge.lockProvider;
    wrapProvider(() => provider.update(snapshot));
    return true;
  });
  endpoint.handle("hosts.status.provide", ([raw]) =>
    bridge.callCtx(
      "hosts.status.provide",
      wrapProvider(() =>
        remoteStatusProvider(plainObject(raw), (error) =>
          bridge.log(
            `[sandbox] ${bridge.pluginId} host status: ${error instanceof Error ? error.message : String(error)}`,
          ),
        ),
      ),
    ),
  );
}

function wrapProvider<T>(build: () => T): T {
  try {
    return build();
  } catch (error) {
    if (error instanceof ProviderBridgeError) {
      throw new SandboxError(error.message, error.code, 400);
    }
    throw error;
  }
}
