/**
 * The actions a plugin or a built-in feature declares in its manifest:
 * taking the handlers, and running one from the owner's own routes.
 */

import type {
  PluginOperationHandler,
  PluginOperationInvokeOptions,
} from "../plugins/sdk/backend.js";
import type { OperationAction } from "../plugins/sdk/operations.js";
import type { PluginManifest } from "../plugins/manifest.js";
import type { DisposableBag } from "../plugins/disposables.js";
import { getActor, getActorTrail } from "../plugins/actor.js";
import {
  registerAction,
  revokeAction,
  type OperationHandler,
} from "./registry.js";
import { emitOperationEvent } from "./events.js";
import { drainPlugin, runOperation } from "./gate.js";

export function operationsUser(): string {
  const userId = getActor();
  if (!userId) {
    throw new Error(
      "ctx.operations needs an acting user: call it inside a request or ctx.asUser",
    );
  }
  return userId;
}

export function createOwnActions(manifest: PluginManifest, bag: DisposableBag) {
  const ownerId = manifest.id;
  let drainRegistered = false;

  const declaredAction = (id: string): OperationAction => {
    const action = manifest.contributes?.operations?.actions?.find(
      (entry) => entry.id === id,
    );
    if (!action) {
      throw new Error(
        `Plugin ${ownerId} cannot register action "${id}": it is not declared in contributes.operations`,
      );
    }
    return action;
  };

  return {
    /** Tells whoever watches for one of the events the manifest declares. */
    emit: async (
      eventId: string,
      payload: unknown,
      options?: { hostId?: number },
    ): Promise<void> => {
      const event = manifest.contributes?.operations?.events?.find(
        (entry) => entry.id === eventId,
      );
      if (!event) {
        throw new Error(
          `Plugin ${ownerId} cannot emit "${eventId}": it is not declared in contributes.operations`,
        );
      }
      await emitOperationEvent({
        eventId,
        pluginId: ownerId,
        hostId: options?.hostId,
        severity: event.severity,
        payload,
      });
    },

    register: (id: string, handler: PluginOperationHandler): void => {
      const registration = registerAction(
        ownerId,
        declaredAction(id),
        handler as OperationHandler,
      );
      bag.add(() => void revokeAction(registration), `action "${id}"`);
      // Added once and after the actions, so disposal, which runs newest
      // first, drains before anything the handlers use is torn down.
      if (!drainRegistered) {
        drainRegistered = true;
        bag.add(() => drainPlugin(ownerId), "operations drain");
      }
    },

    // The owner's own route running its own action, so a button press lands
    // in the same history. The caller stays the origin, not the owner.
    run: async (
      actionId: string,
      options: PluginOperationInvokeOptions = {},
    ) => {
      declaredAction(actionId);
      const trail = getActorTrail();
      return runOperation({
        actionId,
        hostId: options.hostId,
        resourceKey: options.resourceKey,
        input: options.input,
        dryRun: options.dryRun,
        confirmed: options.confirmed,
        idempotencyKey: options.idempotencyKey,
        batchId: options.batchId,
        userId: operationsUser(),
        origin: trail.origin ?? { kind: "plugin", pluginId: ownerId },
        apiKeyScopes: trail.apiKeyScopes,
        apiKeyGrant: trail.apiKeyGrant,
        depth: trail.depth,
      });
    },
  };
}
