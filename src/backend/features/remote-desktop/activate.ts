import path from "node:path";
import { GuacamoleTokenService } from "./token-service.js";
import { currentLogin, tieToLogin } from "./token-login.js";
import { RemoteSessions } from "./sessions.js";
import { BuiltinEngine, setDriveRoot } from "./engine/index.js";
import { createDisplayGateway } from "./display-gateway.js";
import { admitViewer } from "../session-sharing/visits.js";
import { registerRoutes } from "./routes.js";
import { createLiveSessions } from "./live-sessions.js";
import {
  hostPayloadLegacy,
  normalizeImportedHost,
  PORT_KEY,
  readHostSettings,
  REMOTE_PROTOCOLS,
} from "./host-settings.js";
import { createLogger } from "../shared/logger.js";
import { trackConnection } from "../../hosts/open-connections.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { PAGE_PATH } from "./moonlight/stream-page.js";
import { registerOperations } from "./operations.js";
import {
  createConsoleService,
  setRunningConsoleService,
} from "./console-service.js";
import type { FeatureContext } from "../types.js";

export async function activate(ctx: FeatureContext) {
  const log = createLogger(ctx.log);
  // Drive folders stay where the plugin kept them.
  const dataDir = await ctx.files.dataDir();
  setDriveRoot(path.join(dataDir, "rdp-drive"));
  const tokens = new GuacamoleTokenService(log, Date.now, currentLogin);
  const sessions = new RemoteSessions();
  ctx.disposables.add(() => sessions.clear());
  registerOperations(ctx, sessions);

  const enabled = async () =>
    (await ctx.settings.get<boolean>("enabled")) !== false;
  const engine = new BuiltinEngine({
    log,
    sessions,
    onOpen: ({ hostId, ownerUserId }, sessionId) => [
      ctx.hosts.trackSession(hostId),
      trackConnection(hostId, () => engine.endSession(sessionId), ownerUserId),
    ],
  });
  ctx.disposables.add(() => engine.close());

  const router = ctx.http.router({
    // The stream page has no login of its own, only its launch ticket.
    public: [`${PAGE_PATH}/*`],
    // It loads a few dozen files, then sends its ICE candidates one by one.
    publicRateLimit: 600,
  });
  registerRoutes(router, {
    ctx,
    log,
    tokens,
    sessions,
    enabled,
    recordingControl: engine,
  });

  const displays = createConsoleService({
    ctx,
    log,
    tokens,
    sessions,
  });
  ctx.services.provide("remote-desktop.console", { open: displays.open });
  setRunningConsoleService(displays);
  ctx.disposables.add(() => setRunningConsoleService(null));

  // The engine owns its WebSocketServer, so it takes the raw upgrade.
  // Public because a display authenticates with the encrypted, single-use
  // token minted by an authenticated route, not with a session JWT.
  const gateway = createDisplayGateway({
    tokens,
    engine,
    admitViewer,
    tieToLogin,
    mayConnect: async (userId, hostId) =>
      (
        await PermissionManager.getInstance().canAccessHost(
          userId,
          hostId,
          "connect",
        )
      ).hasAccess,
  });
  ctx.ws.upgrade(
    "/display",
    (request, socket, head) =>
      gateway(
        request as Parameters<typeof gateway>[0],
        socket as Parameters<typeof gateway>[1],
        head as Buffer,
      ),
    { public: true },
  );

  for (const protocol of REMOTE_PROTOCOLS) {
    ctx.services.provide(
      "sessions.live",
      createLiveSessions(protocol, {
        ctx,
        sessions,
        isRecording: (id) => engine.isRecordingSession(id),
        tokens,
        endSession: (id) => engine.endSession(id),
      }),
      { name: protocol },
    );
  }

  ctx.registry.provide(
    "remote-desktop.hostImportNormalizer",
    normalizeImportedHost,
  );
  ctx.registry.provide("remote-desktop.hostPayloadLegacy", hostPayloadLegacy);

  // Core's status dot pings these hosts on the protocol's own port.
  for (const protocol of REMOTE_PROTOCOLS) {
    ctx.hosts.status.registerPort(protocol, async (hostId) => {
      const settings = await readHostSettings(ctx, hostId);
      // A device reached by its RustDesk ID has no port to ping.
      if (protocol === "rustdesk" && !settings.rustdeskDirect) return undefined;
      // TigerVNC and others block an address after a few connections that
      // never log in, so a ping would lock the user out.
      if (protocol === "vnc") return null;
      return settings[PORT_KEY[protocol]] as number;
    });
  }
  ctx.hosts.status.registerPort("moonlight", async (hostId) => {
    const settings = await readHostSettings(ctx, hostId);
    return settings.moonlightPort;
  });
}
