import type { Request, Response, Router } from "express";
import { sendResultPage } from "./result-page.js";
import {
  PLUGIN_PATH,
  type AuthSession,
  type AuthSessions,
} from "./auth-session.js";
import type { OpksshDeps } from "./deps.js";
import {
  forward,
  reply,
  REQUEST_COOKIE,
  select,
  type ProxyPaths,
} from "./proxy.js";
import type { TokenStore } from "./token-store.js";
import { getErrorMessage } from "../../utils/error-message.js";

/**
 * The browser reaches these without a Termix session: the sign-in may finish
 * in a different browser, and the identity provider redirects to /callback.
 * Each is matched to its sign-in by the request id, the OAuth state or the
 * tmxp_opkssh_request_id cookie. The proxies are router.use mounts, so
 * authz.json lists them as unlisted.
 */
export const PUBLIC_PATHS = [
  "/chooser/:requestId",
  "/chooser/:requestId/*",
  "/callback",
  "/callback/:requestId",
  "/callback/:requestId/*",
];

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

const NOT_READY = "OPKSSH is not ready yet. Wait a moment, then try again.";
const PROXY_FAILED = "Failed to load authentication page. Please try again.";

export function registerRoutes(
  router: Router,
  deps: OpksshDeps,
  sessions: AuthSessions,
  tokens: TokenStore,
): void {
  /** The feature's public path prefix on this install, base path included. */
  const prefix = (req: Request): string => {
    const base = new URL(deps.baseUrl(req)).pathname.replace(/\/$/, "");
    return `${base}${PLUGIN_PATH}`;
  };

  const pathsFor = (req: Request, requestId: string): ProxyPaths => {
    const base = prefix(req);
    return {
      base,
      chooser: `${base}/chooser/${requestId}`,
      callback: `${base}/callback/${requestId}`,
    };
  };

  /** What follows the sign in's id: nothing, or something from "/" or "?" on. */
  const pathAfter = (req: Request): string => {
    const [bare] = (req.originalUrl || req.url).split("?");
    // Express puts a slash in front when nothing or only a query follows.
    return /^\/(\?|$)/.test(req.url) && !bare.endsWith("/")
      ? req.url.slice(1)
      : req.url;
  };

  const failed = (
    res: Response,
    status: number,
    detail: string,
    requestId?: string,
  ) => sendResultPage(res, status, { ok: false, detail, requestId });

  /** The sign-in a page belongs to, or null after telling the browser. */
  const sessionFor = (req: Request, res: Response): AuthSession | null => {
    const requestId = param(req.params.requestId);
    const session = sessions.get(requestId);
    if (session) return session;
    failed(
      res,
      404,
      "This authentication session has expired or is invalid. Please close this window and try again.",
      requestId,
    );
    return null;
  };

  async function actingUserWithAccess(
    req: Request,
    res: Response,
  ): Promise<{ userId: string; hostId: number } | null> {
    const userId = deps.actor();
    const hostId = Number(param(req.params.hostId));
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({ error: "Invalid host id" });
      return null;
    }
    if (!(await deps.canConnect(userId, hostId))) {
      res.status(404).json({ error: "Host not found" });
      return null;
    }
    return { userId, hostId };
  }

  /**
   * @openapi
   * /plugin-api/opkssh/token/{hostId}:
   *   get:
   *     summary: Get the cached OPKSSH certificate status for a host
   *     description: Whether the current user has a valid cached certificate for this host, and when it expires.
   *     tags: [OPKSSH]
   *     parameters:
   *       - name: hostId
   *         in: path
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Certificate status.
   *       400:
   *         description: Invalid host id.
   *       404:
   *         description: Host not found or not accessible.
   */
  router.get("/token/:hostId", async (req: Request, res: Response) => {
    const target = await actingUserWithAccess(req, res);
    if (!target) return;
    res.json(await tokens.status(target.userId, target.hostId));
  });

  /**
   * @openapi
   * /plugin-api/opkssh/token/{hostId}:
   *   delete:
   *     summary: Forget the cached OPKSSH certificate for a host
   *     description: The next connection to the host asks for a browser sign-in again.
   *     tags: [OPKSSH]
   *     parameters:
   *       - name: hostId
   *         in: path
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Certificate removed, or there was none.
   *       400:
   *         description: Invalid host id.
   *       404:
   *         description: Host not found or not accessible.
   */
  router.delete("/token/:hostId", async (req: Request, res: Response) => {
    const target = await actingUserWithAccess(req, res);
    if (!target) return;
    await tokens.remove(target.userId, target.hostId);
    res.json({ success: true });
  });

  /**
   * Follows OPKSSH's /select hops until it names the identity provider:
   * /select to /select/ on the chooser, then /login on the callback listener,
   * then the provider's authorize URL.
   */
  async function proxySelect(
    res: Response,
    session: AuthSession,
    paths: ProxyPaths,
    targetPath: string,
  ): Promise<void> {
    const { requestId } = session;
    try {
      const { target, local, response } = await select(session, targetPath);
      if (target && local) {
        if (!session.callbackPort && target.port)
          session.callbackPort = Number(target.port);
        // Send the browser through the proxy so it gets the state cookie
        // OPKSSH sets on /login; following it here would swallow it.
        res.redirect(302, `${paths.chooser}${target.pathname}${target.search}`);
        return;
      }
      if (target) {
        const state = target.searchParams.get("state");
        if (state) sessions.registerOAuthState(state, requestId);
        res.redirect(302, target.toString());
        return;
      }
      // 5xx pages carry no upstream text; the details go to the log.
      deps.log.error(
        `OPKSSH /select did not produce an OAuth redirect (status ${response.status}, content type ${response.headers["content-type"] ?? "none"}): ${response.body.toString("utf8").slice(0, 512)}`,
      );
      failed(
        res,
        502,
        "OPKSSH did not return an external OAuth provider URL. " +
          "This typically indicates a configuration mismatch between the provider's redirect_uris " +
          "and the Termix callback path. Check the server log for the OPKSSH response.",
        requestId,
      );
    } catch (error) {
      deps.log.error(
        `Error proxying OPKSSH /select: ${getErrorMessage(error)}`,
      );
      failed(
        res,
        502,
        "Termix could not connect to the local OPKSSH authentication service. " +
          "The OPKSSH process may have exited or is not listening yet.",
        requestId,
      );
    }
  }

  async function proxyPage(
    req: Request,
    res: Response,
    session: AuthSession,
    page: { port: number; own: string; targetPath: string; paths: ProxyPaths },
  ): Promise<void> {
    const { requestId } = session;
    try {
      const response = await forward(req, page.port, page.targetPath);
      reply(res, response, {
        session,
        paths: page.paths,
        own: page.own,
        targetPath: page.targetPath,
        onState: (state) => sessions.registerOAuthState(state, requestId),
        warn: (message) => deps.log.warn(message),
      });
    } catch (error) {
      deps.log.error(
        `Error proxying an OPKSSH page: ${getErrorMessage(error)}`,
      );
      failed(res, 500, PROXY_FAILED, requestId);
    }
  }

  /**
   * @openapi
   * /plugin-api/opkssh/chooser/{requestId}:
   *   get:
   *     summary: Proxy the OPKSSH provider chooser page and its resources
   *     description: Public. Serves OPKSSH's local chooser for one sign-in, rewriting its URLs to this path. Any subpath is proxied too.
   *     tags: [OPKSSH]
   *     parameters:
   *       - name: requestId
   *         in: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Chooser page content.
   *       302:
   *         description: Redirect to the identity provider or the callback listener.
   *       404:
   *         description: Sign-in not found.
   *       502:
   *         description: OPKSSH did not answer as expected.
   *       503:
   *         description: OPKSSH is not ready yet.
   */
  router.use("/chooser/:requestId", async (req: Request, res: Response) => {
    const session = sessionFor(req, res);
    if (!session) return;
    if (!session.localPort) {
      failed(res, 503, NOT_READY, session.requestId);
      return;
    }
    const paths = pathsFor(req, session.requestId);
    const targetPath = pathAfter(req) || "/chooser";
    if (targetPath.startsWith("/select")) {
      await proxySelect(res, session, paths, targetPath);
      return;
    }
    // The browser is sent here for OPKSSH's login listener so it receives
    // the listener's cookies.
    const onCallbackListener = /^\/login(-callback)?(\?|$)/.test(targetPath);
    const port =
      (onCallbackListener && session.callbackPort) || session.localPort;
    await proxyPage(req, res, session, {
      port,
      own: paths.chooser,
      targetPath,
      paths,
    });
  });

  /**
   * @openapi
   * /plugin-api/opkssh/callback:
   *   get:
   *     summary: OAuth callback from the identity provider for an OPKSSH sign-in
   *     description: Public. The redirect URI registered with the identity provider. Finds the sign-in by OAuth state or the tmxp_opkssh_request_id cookie and forwards to its proxied callback listener.
   *     tags: [OPKSSH]
   *     responses:
   *       302:
   *         description: Forwarded to the sign-in's callback listener.
   *       401:
   *         description: No sign-in matches this callback.
   *       503:
   *         description: OPKSSH's callback listener is not ready yet.
   */
  router.get("/callback", (req: Request, res: Response) => {
    const base = prefix(req);
    const state = typeof req.query.state === "string" ? req.query.state : "";
    let session = state ? sessions.takeByOAuthState(state) : undefined;
    if (!session) {
      const cookieId = readCookie(req, REQUEST_COOKIE);
      session = cookieId ? sessions.get(cookieId) : undefined;
      if (session) res.clearCookie(REQUEST_COOKIE, { path: `${base}/` });
    }
    if (!session) {
      deps.log.warn("OPKSSH callback matched no sign-in");
      failed(
        res,
        401,
        "This sign-in is no longer active. Please close this window and try again.",
      );
      return;
    }
    if (!session.callbackPort) {
      failed(res, 503, NOT_READY, session.requestId);
      return;
    }
    const query = req.url.includes("?")
      ? req.url.slice(req.url.indexOf("?"))
      : "";
    res.redirect(302, `${base}/callback/${session.requestId}${query}`);
  });

  /**
   * @openapi
   * /plugin-api/opkssh/callback/{requestId}:
   *   get:
   *     summary: Proxy OPKSSH's local callback listener for one sign-in
   *     description: Public. Forwards to OPKSSH's login-callback listener, which prints the key and certificate once the code exchange succeeds. Any subpath is proxied too.
   *     tags: [OPKSSH]
   *     parameters:
   *       - name: requestId
   *         in: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The listener's page.
   *       404:
   *         description: Sign-in not found.
   *       503:
   *         description: The listener is not ready.
   */
  router.use("/callback/:requestId", async (req: Request, res: Response) => {
    const session = sessionFor(req, res);
    if (!session) return;
    if (!session.callbackPort) {
      failed(res, 503, NOT_READY, session.requestId);
      return;
    }
    const paths = pathsFor(req, session.requestId);
    const after = pathAfter(req);
    // The listener serves /login-callback whatever the public path was.
    const targetPath =
      after === "" || after.startsWith("?") ? `/login-callback${after}` : after;
    await proxyPage(req, res, session, {
      port: session.callbackPort,
      own: paths.callback,
      targetPath,
      paths,
    });
  });
}
