import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import type { DisposableBag } from "./disposables.js";
import { pluginEvents } from "./events.js";

export function createPluginEvents(
  manifest: PluginManifest,
  bag: DisposableBag,
  reportError: (error: unknown) => void,
): PluginContext["events"] {
  const { id: pluginId, capabilities: declared } = manifest;
  return {
    /**
     * A plugin may only emit under its own namespace unless it holds
     * events:core. Without this a plugin could publish "host.status" and be
     * believed as if core had.
     */
    emit: (topic, payload) => {
      if (
        !topic.startsWith(`plugin.${pluginId}.`) &&
        !declared.includes("events:core")
      ) {
        throw new Error(
          `Plugin ${pluginId} may only emit topics under "plugin.${pluginId}.". ` +
            `Declare the events:core capability to emit core topics.`,
        );
      }
      pluginEvents.emit(topic, payload);
    },

    // Core topics (host.*, user.*) carry other users' data, so listening
    // needs events:core too. Any plugin may listen to plugin.* topics.
    on: (topic, listener) => {
      if (!topic.startsWith("plugin.") && !declared.includes("events:core")) {
        throw new Error(
          `Plugin ${pluginId} may only listen to "plugin.*" topics. ` +
            `Declare the events:core capability to listen to core topics.`,
        );
      }
      // A throwing listener counts against the plugin's error budget.
      const counted: typeof listener = (payload) => {
        try {
          const result = listener(payload) as unknown;
          if (result && typeof (result as Promise<void>).then === "function") {
            return (result as Promise<void>).catch((error) => {
              reportError(error);
              throw error;
            });
          }
          return result as never;
        } catch (error) {
          reportError(error);
          throw error;
        }
      };
      const unsubscribe = pluginEvents.on(topic, counted);
      bag.add(unsubscribe, `event listener for "${topic}"`);
      return unsubscribe;
    },
  };
}
