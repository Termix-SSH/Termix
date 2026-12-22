import { isSecondFactorAfterExternalLoginEnabled } from "../../auth/core-auth.js";
import { sessionTimeoutHours } from "../../auth/session-issuer.js";
import { isEmbeddedBackend } from "../../utils/embedded-host.js";
import { createFeatureAuth } from "../auth.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { noteLogin, type LoginEventDetails } from "./new-device.js";
import {
  VERIFY_DECISION,
  connectFactorApplies,
  decide,
  readRules,
} from "./policy.js";
import { registerRoutes } from "./routes.js";
import { mergeSavedRules } from "./upgrade.js";

export async function start(ctx: FeatureContext): Promise<void> {
  const plugin = pluginContextFor(ctx);

  // The local desktop app has no login to guard.
  if (isEmbeddedBackend()) {
    registerRoutes(ctx.http.router(), async () => null);
    return;
  }

  // Throws when it can't finish, which keeps logins refused (policy.ts).
  await mergeSavedRules({ pluginWasOff: await ctx.pluginWasOff.get() });
  await ctx.pluginWasOff.clear();

  // Read every time, so a change on another replica counts right away.
  const rules = async () => readRules(await plugin.settings.getAll("admin"));

  createFeatureAuth(ctx).providePolicy({
    evaluate: async (input) =>
      decide(await rules(), input, {
        sessionHours: await sessionTimeoutHours(),
        afterExternal: isSecondFactorAfterExternalLoginEnabled(),
      }),
    allowRememberDevice: async () => (await rules()).rememberDevice,
  });

  // Background work (metrics, tunnels) never stops for a prompt.
  plugin.hosts.connectPolicy.provide({
    check: async (input) => {
      if (!input.interactive) return { decision: "allow" };
      const current = await rules();
      if (!connectFactorApplies(current, input)) return { decision: "allow" };
      if (
        current.connectFactor === "marked" &&
        (await plugin.settings.getHost<boolean>(
          input.hostId,
          "requireConnectFactor",
        )) !== true
      ) {
        return { decision: "allow" };
      }
      return VERIFY_DECISION;
    },
  });

  plugin.events.on("internal.event", (payload) => {
    const event = payload as {
      event?: string;
      userId?: string;
      details?: LoginEventDetails;
    };
    if (event?.event !== "user_login" || !event.userId) return;
    const { userId, details = {} } = event;
    void (async () => {
      if ((await rules()).newDeviceNotice) {
        await noteLogin(
          { kv: plugin.kv, settings: plugin.settings, notify: ctx.notify },
          userId,
          details,
        );
      }
    })().catch((error) =>
      ctx.log.warn(
        `Could not check the sign in device: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  });

  registerRoutes(ctx.http.router(), rules);
}
