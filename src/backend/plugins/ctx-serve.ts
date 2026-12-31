import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { getRequestBaseUrlWithForceHTTPS } from "../http/request-origin.js";
import type { DisposableBag } from "./disposables.js";
import { createPluginRouter, unregisterPluginHttp } from "./http.js";
import { capabilityRefused } from "./permissions.js";
import { registerPluginWsRoute, registerPluginWsUpgrade } from "./ws.js";

/** What a plugin serves: its HTTP routes and its sockets. */
export function createPluginServe(
  manifest: PluginManifest,
  bag: DisposableBag,
  reportError: (error: unknown) => void,
): Pick<PluginContext, "http" | "ws"> {
  const { id: pluginId, capabilities: declared } = manifest;
  const assertServes = () => {
    if (!declared.includes("network:serve")) {
      throw capabilityRefused(pluginId, "network:serve");
    }
  };

  return {
    http: {
      router: (options) => {
        // Declared here, granted per request: the grant lives in the database
        // and router() has to be synchronous so a plugin can register routes
        // inline in activate. http.ts re-checks on every request.
        assertServes();

        const router = createPluginRouter({
          manifest,
          options,
          reportError,
        });

        bag.add(
          () => unregisterPluginHttp(pluginId),
          `HTTP router for ${pluginId}`,
        );
        return router as never;
      },
      baseUrl: (req) =>
        getRequestBaseUrlWithForceHTTPS(
          req as Parameters<typeof getRequestBaseUrlWithForceHTTPS>[0],
        ),
    },

    ws: {
      route: (path, wsHandler, options) => {
        assertServes();
        // Only a signed-in caller's socket counts against the error budget,
        // so an anonymous peer cannot switch the plugin off.
        const counted: typeof wsHandler = async (connection) => {
          try {
            return await wsHandler(connection);
          } catch (error) {
            if (connection.userId) reportError(error);
            throw error;
          }
        };
        const dispose = registerPluginWsRoute(
          pluginId,
          path,
          counted,
          declared,
          options,
        );
        bag.add(dispose, `WebSocket route "${path}"`);
      },

      upgrade: (path, upgradeHandler, options) => {
        assertServes();
        const dispose = registerPluginWsUpgrade(
          pluginId,
          path,
          upgradeHandler as never,
          declared,
          options,
        );
        bag.add(dispose, `WebSocket upgrade "${path}"`);
      },
    },
  };
}
