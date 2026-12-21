import { getActor } from "../../plugins/actor.js";
import { createPluginProcess } from "../../plugins/ctx-process.js";
import { DisposableBag } from "../../plugins/disposables.js";
import { getPluginDataDir } from "../../plugins/paths.js";
import { sealForPlugin, unsealForPlugin } from "../../plugins/plugin-seal.js";
import { getRequestBaseUrlWithForceHTTPS } from "../../utils/request-origin.js";
import { createFeatureAuth } from "../auth.js";
import type { FeatureContext } from "../types.js";
import { createAuthSessions } from "./auth-session.js";
import { binarySpec } from "./binary.js";
import type { OpksshDeps } from "./deps.js";
import { createOpksshProvider } from "./provider.js";
import { PUBLIC_PATHS, registerRoutes } from "./routes.js";
import { tokens as tokensTable } from "./tables.js";
import { createTokenStore } from "./token-store.js";

/** Core's own modules behind the deps OPKSSH uses. */
export function coreDeps(ctx: FeatureContext): OpksshDeps {
  const bag = new DisposableBag(ctx.id);
  ctx.disposables.add(() => bag.disposeAll(), "opkssh processes");
  const audit = async (
    action: string,
    details: string,
    outcome: { success: boolean; errorMessage?: string },
  ) => {
    try {
      const { logAudit } = await import("../../utils/audit-logger.js");
      await logAudit({
        userId: getActor() ?? null,
        username: `plugin:${ctx.id}`,
        action: `plugin_${action}`,
        resourceType: "plugin",
        resourceId: ctx.id,
        resourceName: ctx.manifest.name,
        details,
        success: outcome.success,
        errorMessage: outcome.errorMessage,
      });
    } catch {
      // Auditing must never break the caller.
    }
  };
  const processes = createPluginProcess({
    manifest: ctx.manifest,
    bag,
    audit,
  });
  return {
    log: ctx.log,
    seal: (value) => sealForPlugin(ctx.id, value),
    unseal: (value) => unsealForPlugin(ctx.id, value),
    dataDir: () => getPluginDataDir(ctx.id),
    actor: () => getActor(),
    canConnect: async (userId, hostId) => {
      const { PermissionManager } =
        await import("../../utils/permission-manager.js");
      const access = await PermissionManager.getInstance().canAccessHost(
        userId,
        hostId,
        "connect",
      );
      return access.hasAccess;
    },
    baseUrl: (req) => getRequestBaseUrlWithForceHTTPS(req),
    run: (file, args) => processes.run(file, args),
    ensureBinary: (spec) => processes.ensureBinary(spec),
    persist: (options) => ctx.db.persist(options),
    client: () => ctx.db.client(),
  };
}

/** Wires OPKSSH up with the given deps. */
export function startOpkssh(ctx: FeatureContext, deps: OpksshDeps): void {
  const table = ctx.db.define(tokensTable);
  const tokens = createTokenStore(deps, table);

  // Fetched on the first sign-in, not at start: most servers never use it.
  let binary: Promise<string> | null = null;
  const binaryPath = () => {
    if (!binary) {
      binary = Promise.resolve()
        .then(() => deps.ensureBinary(binarySpec()))
        .catch((error) => {
          binary = null;
          throw error;
        });
    }
    return binary;
  };

  const sessions = createAuthSessions(deps, { tokens, binaryPath });
  ctx.disposables.add(() => sessions.closeAll(), "opkssh sign-ins");

  createFeatureAuth(ctx).registerSshAuthProvider(
    createOpksshProvider(deps, tokens, sessions),
  );

  registerRoutes(
    ctx.http.router({ public: PUBLIC_PATHS }),
    deps,
    sessions,
    tokens,
  );
}

export function start(ctx: FeatureContext): void {
  startOpkssh(ctx, coreDeps(ctx));
}
