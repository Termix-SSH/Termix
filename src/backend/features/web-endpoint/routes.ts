import { randomBytes } from "node:crypto";
import type { Request, Response, Router } from "express";
import {
  accessRefusalBody,
  assertConnectAllowed,
} from "../../hosts/connect-policy.js";
import { HOST_KEY_MESSAGES } from "../../hosts/host-key-policy.js";
import {
  isElectronIpcAvailable,
  requestFromElectronMain,
} from "../../utils/electron-ipc-bridge.js";
import {
  hostKeyRefusalReason,
  isHostKeyRefusal,
} from "../shared/host-key-refusal.js";
import {
  runningTunnelsAccess,
  type TunnelsAccess,
} from "../tunnels/service.js";
import type { TunnelListener } from "../tunnels/listener.js";
import { buildWebEndpointTunnelName } from "../tunnels/utils.js";
import type { FeatureContext } from "../types.js";
import type { CertificateWatch } from "./certificate-watch.js";
import { createCertificateStore } from "./certificates.js";
import { parseWebUiConfig, wayTo, type WebEndpoint } from "./config.js";
import { peerCertificate, serverDial, type Dial } from "./connect.js";
import { cleanBase, createPages, PAGE_PATH, SOCKET_PATH } from "./pages.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { urlHost } from "../../utils/url-host.js";

/** Marks a page made from a running tunnel rather than saved on a host. */
const TUNNEL_PAGE_PREFIX = "tunnel:";
const TUNNEL_IDLE_MS = 10 * 60_000;
/** The desktop app talks to the tunnel itself, so nothing reopens it. */
const DESKTOP_TUNNEL_IDLE_MS = 60 * 60_000;
const GRANT_MS = 10 * 60_000;

/** The desktop app's own shell, when this server runs inside it. */
interface DesktopShell {
  available: () => boolean;
  request: (channel: string, payload: unknown) => Promise<unknown>;
}

export interface RouteDeps {
  ctx: FeatureContext;
  tunnels?: () => TunnelsAccess | null;
  desktop?: DesktopShell;
  hasSsh?: (hostId: number) => Promise<boolean>;
  watch?: Pick<CertificateWatch, "seen" | "forHost">;
}

/** Whether a host has SSH, for pages that use it only when it does. */
async function hostHasSsh(hostId: number): Promise<boolean> {
  const { createCurrentHostResolutionRepository } =
    await import("../../database/repositories/factory.js");
  const repository = createCurrentHostResolutionRepository();
  const ownerId = await repository.findHostOwnerId(hostId);
  const host = ownerId ? await repository.findHostById(hostId, ownerId) : null;
  return !!host && host.enableSsh !== false;
}

/** A refusal the client has words for. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown> & { error: string },
  ) {
    super(body.error);
  }
}

/** The plain words for a failed connect. The rest goes to the log. */
function connectFailure(error: unknown): { error: string; code: string } {
  const text = getErrorMessage(error);
  if (isHostKeyRefusal(text)) {
    return hostKeyRefusalReason(text) === "unverified"
      ? { error: HOST_KEY_MESSAGES.HOST_KEY_UNVERIFIED, code: "host-key-new" }
      : { error: HOST_KEY_MESSAGES.HOST_KEY_CHANGED, code: "host-key-changed" };
  }
  return { error: connectReason(text), code: "unreachable" };
}

function connectReason(text: string): string {
  if (/authentication|permission denied/i.test(text)) {
    return "Authentication failed";
  }
  if (/refused/i.test(text)) return "Connection refused";
  if (/timed? ?out/i.test(text)) return "Timed out";
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return "Could not resolve the host";
  return "The host is unreachable";
}

export function registerRoutes(router: Router, deps: RouteDeps): void {
  const { ctx } = deps;
  const tunnels = deps.tunnels ?? runningTunnelsAccess;
  const desktop = deps.desktop ?? {
    available: isElectronIpcAvailable,
    request: requestFromElectronMain,
  };
  const hasSsh = deps.hasSsh ?? hostHasSsh;
  const certificates = createCertificateStore(ctx.kv);
  const pages = createPages(ctx);

  // Public, since the sandboxed page has no login: its ticket is checked.
  router.use(PAGE_PATH, pages.http);
  ctx.ws.upgrade(
    SOCKET_PATH,
    (request, socket, head) =>
      pages.socket(
        request as Parameters<typeof pages.socket>[0],
        socket as Parameters<typeof pages.socket>[1],
        head as Buffer,
      ),
    { public: true },
  );

  async function savedPage(hostId: number, endpointId: string) {
    const access = await ctx.hosts.checkAccess(hostId, "connect");
    const host = access.hasAccess ? await ctx.hosts.get(hostId) : null;
    if (!host) throw new Refusal(404, { error: "Host not found" });
    const enabled = await ctx.settings.getHost<boolean>(hostId, "enableWebUi");
    const endpoint = enabled
      ? parseWebUiConfig(
          await ctx.settings.getHost(hostId, "webUiConfig"),
        ).endpoints.find((entry) => entry.id === endpointId)
      : undefined;
    if (!endpoint) {
      throw new Refusal(404, { error: "Page not found", code: "no-page" });
    }
    return { host, endpoint };
  }

  /**
   * The page of a running tunnel, under the id `tunnel:<name>`. Its port comes
   * from the running tunnel, never from the client.
   */
  async function tunnelPage(
    hostId: number,
    endpointId: string,
    scheme: unknown,
  ) {
    const access = await ctx.hosts.checkAccess(hostId, "connect");
    const host = access.hasAccess ? await ctx.hosts.get(hostId) : null;
    if (!host) throw new Refusal(404, { error: "Host not found" });
    const name = endpointId.slice(TUNNEL_PAGE_PREFIX.length);
    const listener = await tunnels()?.listener(name);
    if (!listener || listener.hostId !== hostId) {
      throw new Refusal(404, { error: "Page not found", code: "no-page" });
    }
    const endpoint: WebEndpoint = {
      id: endpointId,
      label: `Tunnel port ${listener.port}`,
      scheme: scheme === "https" ? "https" : "http",
      port: listener.port,
      path: "/",
      access: "termix",
      render: "embedded",
    };
    return { host, endpoint, listener };
  }

  // Two tabs that open one page together share the one connect.
  const forwarding = new Map<string, Promise<Dial>>();
  function tunnelTo(
    hostId: number,
    endpoint: WebEndpoint,
    idleTimeoutMs: number,
    targetHost = "127.0.0.1",
  ): Promise<Dial> {
    const name = buildWebEndpointTunnelName(hostId, endpoint.id);
    const key = `${name}:${endpoint.port}`;
    const running = forwarding.get(key);
    if (running) return running;
    const access = tunnels();
    if (!access) return Promise.reject(new Error("Tunnels are not running"));
    const opening = access
      .forward(
        hostId,
        {
          targetHost,
          targetPort: endpoint.port,
          bindHost: "127.0.0.1",
        },
        { name, idleTimeoutMs },
      )
      .then(({ bindPort }) => ({ host: "127.0.0.1", port: bindPort }))
      .finally(() => forwarding.delete(key));
    forwarding.set(key, opening);
    return opening;
  }

  async function answering<T>(connect: () => Promise<T>): Promise<T> {
    try {
      return await connect();
    } catch (error) {
      ctx.log.warn(`Could not open a web page: ${String(error)}`);
      throw new Refusal(502, connectFailure(error));
    }
  }

  /** The accepted fingerprint, null for a trusted certificate. */
  async function checkCertificate(
    userId: string,
    hostId: number,
    endpoint: WebEndpoint,
    dial: Dial,
    name: string,
    trust: unknown,
  ): Promise<string | null> {
    if (endpoint.scheme !== "https") return null;
    const seen = await answering(() => peerCertificate(dial, name));
    const { trusted, ...certificate } = seen;
    const { fingerprint } = certificate;
    let accepted: string | null = null;
    if (!trusted) {
      accepted = await certificates.accepted(userId, hostId, endpoint.id);
      if (accepted !== fingerprint) {
        if (trust !== fingerprint) {
          throw new Refusal(409, {
            error: "The certificate is not trusted",
            code: "certificate",
            certificate: { ...certificate, changed: accepted !== null },
          });
        }
        await certificates.accept(userId, hostId, endpoint.id, fingerprint);
      }
    }
    // A saved page's end date is remembered, so a tunnel page warns too.
    if (!endpoint.id.startsWith(TUNNEL_PAGE_PREFIX)) {
      void deps.watch?.seen(hostId, endpoint.id, seen).catch((error) => {
        ctx.log.warn(`Could not keep a certificate date: ${String(error)}`);
      });
    }
    return trusted ? null : fingerprint;
  }

  /** Checks everything and connects. Answers with how to show the page. */
  async function open(req: Request, separateWindow: boolean) {
    const userId = ctx.currentActor();
    if (!userId) {
      throw new Refusal(401, { error: "Authentication required" });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hostId = Number(body.hostId);
    const { endpointId } = body;
    if (
      !Number.isSafeInteger(hostId) ||
      hostId < 1 ||
      typeof endpointId !== "string"
    ) {
      throw new Refusal(400, { error: "Invalid request" });
    }
    const {
      host,
      endpoint,
      listener = null,
    }: {
      host: { ip: string };
      endpoint: WebEndpoint;
      listener?: TunnelListener | null;
    } = endpointId.startsWith(TUNNEL_PAGE_PREFIX)
      ? await tunnelPage(hostId, endpointId, body.scheme)
      : await savedPage(hostId, endpointId);
    try {
      await assertConnectAllowed({
        userId,
        hostId,
        protocol: "ssh",
        purpose: "web-page",
        profile: "forward",
        interactive: true,
        origin: ctx.id,
      });
    } catch (error) {
      const refused = accessRefusalBody(error);
      throw refused ? new Refusal(403, refused) : error;
    }

    const onDesktop = desktop.available();
    if (separateWindow && !onDesktop) {
      throw new Refusal(400, { error: "Only in the desktop app" });
    }
    // A tunnel's own listener is already here, or is reached over SSH.
    const way: ReturnType<typeof wayTo> | "listener" = listener
      ? listener.on === "server"
        ? "listener"
        : "ssh"
      : wayTo(endpoint, await hasSsh(hostId));
    // The name the page is asked for and its certificate checked against.
    const address = listener ? "localhost" : host.ip;
    const path = endpoint.path || "/";
    const direct = `${endpoint.scheme}://${urlHost(host.ip)}:${endpoint.port}`;
    const audit = () =>
      ctx.audit.record({
        action: "web_page_open",
        resourceType: "host",
        resourceId: String(hostId),
        resourceName: endpoint.label,
        details: `${way} port ${endpoint.port}`,
        success: true,
      });

    if (way === "client" && !onDesktop) {
      await audit();
      return { mode: "direct", url: direct + path };
    }
    // The desktop app's server is this computer, so nothing is reached that
    // its user could not reach anyway.
    if (
      way === "server" &&
      !onDesktop &&
      (await ctx.settings.get<boolean>("allowServerTargets")) !== true
    ) {
      throw new Refusal(403, {
        error: "This server may not connect to hosts without SSH",
        code: "server-targets-off",
      });
    }
    const connect = (): Promise<Dial> =>
      way === "listener"
        ? Promise.resolve({ host: listener!.address, port: listener!.port })
        : way === "ssh"
          ? tunnelTo(
              hostId,
              endpoint,
              onDesktop ? DESKTOP_TUNNEL_IDLE_MS : TUNNEL_IDLE_MS,
              listener?.address,
            )
          : onDesktop
            ? Promise.resolve({ host: host.ip, port: endpoint.port })
            : serverDial(host.ip, endpoint.port);
    const dial = await answering(connect);
    const certificate = await checkCertificate(
      userId,
      hostId,
      endpoint,
      dial,
      address,
      body.trust,
    );
    await audit();

    if (onDesktop) {
      const url =
        (way === "ssh" || way === "listener"
          ? `${endpoint.scheme}://${urlHost(dial.host)}:${dial.port}`
          : direct) + path;
      if (separateWindow) {
        await desktop.request("open-isolated-window", {
          url,
          title: endpoint.label,
          certificate,
          downloads: true,
        });
        return { mode: "window" };
      }
      const grant = randomBytes(24).toString("hex");
      await desktop.request("web-view-grant", {
        grant,
        pluginId: ctx.id,
        url,
        certificate,
        downloads: true,
        userId,
        expiresAt: Date.now() + GRANT_MS,
      });
      return { mode: "view", grant };
    }

    const ticket = pages.open(
      { userId, sessionId: (req as { sessionId?: string }).sessionId },
      {
        hostId,
        endpoint,
        address,
        base: cleanBase(body.base),
        dial,
        redial: connect,
        certificate,
      },
    );
    return {
      mode: "page",
      ticket: ticket.id,
      path: `${PAGE_PATH}/${ticket.id}`,
      start: path,
    };
  }

  const answer =
    (run: (req: Request) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        res.json(await run(req));
      } catch (error) {
        if (error instanceof Refusal) {
          res.status(error.status).json(error.body);
          return;
        }
        ctx.log.error("Could not open a web page", error as Error);
        res.status(500).json({ error: "Could not open the page" });
      }
    };

  /**
   * @openapi
   * /plugin-api/web-endpoint/launch:
   *   post:
   *     summary: Open a host's web page
   *     description: >
   *       Checks access and connect policy, connects over SSH and returns how to
   *       show the page. In a browser that is a path under
   *       /plugin-api/web-endpoint for a sandboxed frame. It holds a ticket for
   *       this user, host and page, has to be opened within a minute and ends
   *       with the login that asked for it. A certificate the browser would
   *       warn about gives a 409 until the same request names its fingerprint
   *       in trust.
   *     tags:
   *       - Web pages
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - hostId
   *               - endpointId
   *             properties:
   *               hostId:
   *                 type: integer
   *               endpointId:
   *                 type: string
   *                 description: A saved page, or "tunnel:" and the name of a running tunnel.
   *               scheme:
   *                 type: string
   *                 enum: [http, https]
   *                 description: For a tunnel page.
   *               base:
   *                 type: string
   *               trust:
   *                 type: string
   *     responses:
   *       200:
   *         description: How to show the page.
   *       400:
   *         description: Invalid request.
   *       401:
   *         description: Authentication required.
   *       403:
   *         description: Refused by a connect policy, or this server may not connect to hosts without SSH.
   *       404:
   *         description: No such host or page.
   *       409:
   *         description: The certificate has to be accepted first.
   *       502:
   *         description: The page could not be reached.
   */
  router.post(
    "/launch",
    ctx.rbac.require("use") as never,
    answer((req) => open(req, false)),
  );

  /**
   * @openapi
   * /plugin-api/web-endpoint/certificates/{hostId}:
   *   get:
   *     summary: When the certificates of a host's https pages end
   *     description: >
   *       Nothing is dialed. Answers with what the daily check or the last
   *       opening of each page saw. Times are in milliseconds.
   *     tags:
   *       - Web pages
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The known certificates, one per page.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 certificates:
   *                   type: array
   *                   items:
   *                     type: object
   *                     properties:
   *                       endpointId:
   *                         type: string
   *                       validFrom:
   *                         type: number
   *                       validTo:
   *                         type: number
   *                       seenAt:
   *                         type: number
   *       401:
   *         description: Authentication required.
   *       403:
   *         description: Missing the web pages permission.
   *       404:
   *         description: No such host.
   */
  router.get(
    "/certificates/:hostId",
    ctx.rbac.require("use") as never,
    answer(async (req) => {
      const hostId = Number(req.params.hostId);
      const allowed =
        Number.isSafeInteger(hostId) &&
        hostId > 0 &&
        (await ctx.hosts.checkAccess(hostId, "connect")).hasAccess;
      if (!allowed) throw new Refusal(404, { error: "Host not found" });
      return { certificates: (await deps.watch?.forHost(hostId)) ?? [] };
    }),
  );

  /**
   * @openapi
   * /plugin-api/web-endpoint/open-window:
   *   post:
   *     summary: Open a host's web page in its own desktop window
   *     description: Same checks as launch. Only in the desktop app.
   *     tags:
   *       - Web pages
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - hostId
   *               - endpointId
   *             properties:
   *               hostId:
   *                 type: integer
   *               endpointId:
   *                 type: string
   *               trust:
   *                 type: string
   *     responses:
   *       200:
   *         description: The window opened.
   *       400:
   *         description: Invalid request, or not the desktop app.
   *       401:
   *         description: Authentication required.
   *       403:
   *         description: Refused by a connect policy.
   *       404:
   *         description: No such host or page.
   *       409:
   *         description: The certificate has to be accepted first.
   *       502:
   *         description: The page could not be reached.
   */
  router.post(
    "/open-window",
    ctx.rbac.require("use") as never,
    answer((req) => open(req, true)),
  );

  /**
   * @openapi
   * /plugin-api/web-endpoint/sign-in:
   *   post:
   *     summary: Sign in to a page that uses HTTP basic auth
   *     description: Kept on the server for this open page only.
   *     tags:
   *       - Web pages
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - ticket
   *               - username
   *               - password
   *             properties:
   *               ticket:
   *                 type: string
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *     responses:
   *       200:
   *         description: The page can be loaded again.
   *       400:
   *         description: Invalid request.
   *       401:
   *         description: Authentication required.
   *       404:
   *         description: The page is not open for this user.
   */
  router.post(
    "/sign-in",
    ctx.rbac.require("use") as never,
    answer(async (req) => {
      const userId = ctx.currentActor();
      if (!userId) {
        throw new Refusal(401, { error: "Authentication required" });
      }
      const { ticket, username, password } = (req.body ?? {}) as Record<
        string,
        unknown
      >;
      if (
        typeof ticket !== "string" ||
        typeof username !== "string" ||
        typeof password !== "string" ||
        username.length + password.length > 1024
      ) {
        throw new Refusal(400, { error: "Invalid request" });
      }
      if (!pages.signIn(userId, ticket, { username, password })) {
        throw new Refusal(404, { error: "Page not found", code: "no-page" });
      }
      return { success: true };
    }),
  );
}
