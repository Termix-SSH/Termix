import {
  registerAction,
  revokeAction,
  type OperationRunContext,
} from "../../operations/registry.js";
import { drainPlugin } from "../../operations/gate.js";
import type { FeatureContext } from "../types.js";
import type { HostStatusService } from "./status-service.js";

export const CHECK_ACTION = "host-status.check";

function requireHost(context: OperationRunContext): number {
  if (context.hostId === undefined) throw new Error("This needs a host");
  return context.hostId;
}

/** Reachability as an action, so it shows as a tile and rules can use it. */
export function registerOperations(
  ctx: FeatureContext,
  service: HostStatusService,
): void {
  const action = ctx.manifest.contributes?.operations?.actions?.find(
    (entry) => entry.id === CHECK_ACTION,
  );
  if (!action) throw new Error(`${CHECK_ACTION} is not in the manifest`);

  const registration = registerAction(ctx.id, action, {
    run: async (_input, context) => {
      const entry = await service.check(requireHost(context));
      if (!entry) {
        return {
          summary: "Status checks are off for this host",
          data: { value: null, status: "unknown", label: "Not checked" },
        };
      }
      const online = entry.status === "online";
      const label = online ? "Online" : "Offline";
      return {
        summary: label,
        data: {
          value: entry.status,
          status: online ? "ok" : "fail",
          label,
          lastChecked: entry.lastChecked,
        },
      };
    },
  });
  ctx.disposables.add(() => void revokeAction(registration), CHECK_ACTION);
  // Disposal runs newest first, so this drains before the action goes.
  ctx.disposables.add(() => drainPlugin(ctx.id), "operations drain");
}
