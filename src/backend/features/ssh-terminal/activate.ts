import { admitViewer } from "../session-sharing/visits.js";
import { recordTerminal } from "../session-recording/terminal.js";
import { createLogger } from "../shared/logger.js";
import { hostImportNormalizer, hostPayloadLegacy } from "./host-import.js";
import { createHistoryRepository } from "./history-repository.js";
import { registerOperations } from "./operations.js";
import { toLiveRow } from "./live-list.js";
import { createAgentSessions } from "./agent-sessions.js";
import { createLiveSessions } from "./live-sessions.js";
import { registerTerminalRoutes } from "./routes.js";
import { registerCloudflareTransport } from "./cloudflare-transport.js";
import {
  DEFAULT_TIMEOUT_MINUTES,
  TerminalSessionManager,
} from "./session-manager.js";
import { type TerminalHistoryV1, type TmuxSessionsV1 } from "./services.js";
import { tmuxSessions } from "./tmux-sessions.js";
import { ADMIN_KEYS } from "./settings.js";
import { commandHistory, type CommandHistoryRow } from "./tables.js";
import { createTerminalSocket } from "./terminal-socket.js";
import { createLocalTerminalSocket } from "./local-terminal.js";
import {
  validateAdminSettings,
  validateUserSettings,
} from "./settings-validation.js";
import type { FeatureContext } from "../types.js";

/**
 * A service another plugin may or may not provide, or null when nobody
 * provides it right now. Asked each time, since providers come and go.
 */
async function optionalService<T extends object>(
  ctx: FeatureContext,
  service: string,
): Promise<T | null> {
  const providers = await ctx.services.providers(service);
  return providers?.length ? ctx.services.get<T>(service) : null;
}

export async function activate(ctx: FeatureContext) {
  const log = createLogger(ctx.log);
  ctx.settings.onValidate("admin", validateAdminSettings);
  ctx.settings.onValidate("user", validateUserSettings);

  const table = ctx.db.define<CommandHistoryRow>(commandHistory);
  const history = createHistoryRepository(ctx.db, table);
  registerOperations(
    ctx,
    history,
    (userId) => sessionManager.getUserSessions(userId).map(toLiveRow),
    createAgentSessions(ctx, () => sessionManager),
  );

  // Read on every detach, so it is kept current rather than awaited there.
  let timeoutMinutes = DEFAULT_TIMEOUT_MINUTES;
  const applyTimeout = (value: unknown) => {
    const minutes = Number(value);
    timeoutMinutes =
      Number.isFinite(minutes) && minutes > 0
        ? minutes
        : DEFAULT_TIMEOUT_MINUTES;
  };
  const refreshTimeout = async () =>
    applyTimeout(await ctx.settings.get(ADMIN_KEYS.sessionTimeoutMinutes));
  await refreshTimeout();
  ctx.settings.onChange(ADMIN_KEYS.sessionTimeoutMinutes, applyTimeout);

  const sessionManager = new TerminalSessionManager({
    log,
    getTimeoutMinutes: () => timeoutMinutes,
    record: recordTerminal,
  });
  ctx.disposables.add(() => sessionManager.destroyAll());

  const cloudflare = registerCloudflareTransport(ctx);
  const socket = createTerminalSocket({
    ctx,
    cloudflareClaims: cloudflare.claims,
    log,
    sessionManager,
    getTmux: async () =>
      (await optionalService<TmuxSessionsV1>(ctx, "tmux.sessions")) ??
      tmuxSessions,
    admitViewer,
  });

  // Public with optional auth: a share-link guest arrives with a ticket
  // instead of a session, so that check happens where the token is understood.
  ctx.ws.route(
    "/terminal",
    (connection) => {
      // Also picks up a value the boot migration wrote after activation.
      void refreshTimeout().catch(() => {});
      return socket.handleConnection(connection);
    },
    {
      public: true,
      optionalAuth: true,
    },
  );
  ctx.disposables.add(() => socket.closeAll());

  // The desktop app's own shell. Refuses on a server.
  const localTerminal = createLocalTerminalSocket(ctx);
  ctx.ws.route("/local-terminal", (connection) =>
    localTerminal.handleConnection(connection),
  );
  ctx.disposables.add(() => localTerminal.closeAll());

  registerTerminalRoutes(ctx.http.router({ rawBody: true }), {
    ctx,
    log,
    sessionManager,
    history,
  });

  const liveSessions = createLiveSessions(
    ctx,
    sessionManager,
    () => timeoutMinutes,
  );
  // sessions.live is keyed by session type; remote desktop provides the others.
  ctx.services.provide("sessions.live", liveSessions, { name: "ssh" });

  const terminalHistory: TerminalHistoryV1 = {
    list: async (hostId, limit = 200) => {
      const userId = ctx.currentActor();
      if (!userId) return [];
      return history.listCommandsForHost(userId, hostId, limit);
    },
  };
  ctx.services.provide("terminal.history", terminalHistory);

  ctx.registry.provide(
    "ssh-terminal.hostImportNormalizer",
    hostImportNormalizer,
  );
  ctx.registry.provide("ssh-terminal.hostPayloadLegacy", hostPayloadLegacy);

  ctx.log.info("SSH terminal mounted at /plugin-ws/ssh-terminal/terminal");
}
