import type http from "node:http";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { runAsActor } from "../../plugins/actor.js";
import {
  createPageHttpProxy,
  createPageSocketProxy,
  type PageUpstream,
} from "../../http/page-proxy/forward.js";
import { createPageSite } from "../../http/page-proxy/site.js";
import {
  createSiteState,
  type SiteState,
} from "../../http/page-proxy/site-state.js";
import {
  createPageTickets,
  type PageOwner,
  type PageTicket,
} from "../../http/page-proxy/tickets.js";
import { createPageAgent, type Dial } from "./connect.js";
import type { WebEndpoint } from "./config.js";

export const PAGE_PATH = "/p";
export const SOCKET_PATH = "/socket";
const DEFAULT_BASE = "/plugin-api/web-endpoint";

/** One page opened by one login. It can't be pointed anywhere else. */
export interface OpenPage {
  hostId: number;
  endpointId: string;
  /** What it was opened for. A changed page or certificate opens anew. */
  key: string;
  /** Where the browser reaches this feature, which can be under a path. */
  base: string;
  url: string;
  aliases: string[];
  agent: http.Agent;
  dial: Dial;
  /** Opens the tunnel again when it closed. */
  redial: () => Promise<Dial>;
  state: SiteState;
}

export interface PageRequestTo {
  hostId: number;
  endpoint: WebEndpoint;
  /** The host's own address, which its page may call itself. */
  address: string;
  base: string;
  dial: Dial;
  redial: () => Promise<Dial>;
  certificate: string | null;
}

/** The path the browser has this feature's routes at, or the usual one. */
export function cleanBase(value: unknown): string {
  return typeof value === "string" &&
    value.length < 200 &&
    /^(?:\/[\w.~-]+)*\/plugin-api\/web-endpoint$/.test(value) &&
    !/\/\.\.?(?:\/|$)/.test(value)
    ? value
    : DEFAULT_BASE;
}

/** An IPv6 address needs brackets in a URL. */
export function urlHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/** Everything about a page as it was saved, so an edit opens a new session. */
function keyOf(to: PageRequestTo): string {
  const { scheme, port, access, termixRoute } = to.endpoint;
  return JSON.stringify([
    scheme,
    port,
    access,
    termixRoute,
    to.address,
    to.base,
    to.certificate,
  ]);
}

export function createPages(ctx: PluginContext) {
  const tickets = createPageTickets<OpenPage>();
  ctx.disposables.add(() => tickets.endAll());

  const mayOpen = async ({ userId, target }: PageTicket<OpenPage>) => {
    if (!(await ctx.rbac.hasFor(userId, "use"))) return false;
    const access = await runAsActor(userId, "request", () =>
      ctx.hosts.checkAccess(target.hostId, "connect"),
    );
    return access.hasAccess;
  };

  const upstream = async (
    { userId, target }: PageTicket<OpenPage>,
    again?: boolean,
  ): Promise<PageUpstream> => {
    if (again) {
      target.dial = await runAsActor(userId, "request", target.redial);
    }
    return { url: target.url, headers: {}, agent: target.agent };
  };

  const site = createPageSite<OpenPage>({
    state: ({ target }) => target.state,
    prefix: ({ id, target }) => `${target.base}${PAGE_PATH}/${id}`,
    socketPath: ({ target }) =>
      target.base.replace("/plugin-api/", "/plugin-ws/") + SOCKET_PATH,
    aliases: ({ target }) => target.aliases,
  });
  const common = { tickets, mayOpen, upstream, site };

  return {
    http: createPageHttpProxy(common),
    socket: createPageSocketProxy(common),

    /** The page's ticket, the one this login already has when there is one. */
    open(owner: PageOwner, to: PageRequestTo): PageTicket<OpenPage> {
      const { hostId, endpoint, dial, redial } = to;
      const key = keyOf(to);
      const found = tickets.find(
        owner,
        (target) =>
          target.hostId === hostId &&
          target.endpointId === endpoint.id &&
          target.key === key,
      );
      if (found) {
        found.target.dial = dial;
        found.target.redial = redial;
        return found;
      }
      const secure = endpoint.scheme === "https";
      // Over SSH the page is asked for on the host itself.
      const local = `${endpoint.scheme}://127.0.0.1:${endpoint.port}`;
      const named = `${endpoint.scheme}://${urlHost(to.address)}:${endpoint.port}`;
      const target: OpenPage = {
        hostId,
        endpointId: endpoint.id,
        key,
        base: to.base,
        url: local,
        aliases: [new URL(named).origin],
        dial,
        redial,
        state: createSiteState(),
        agent: createPageAgent({
          secure,
          dial: () => target.dial,
          name: to.address,
          accepted: to.certificate,
        }),
      };
      return tickets.issue(owner, target);
    },

    /** Answers a page that asked for a login. False when it is not theirs. */
    signIn(
      userId: string,
      id: string,
      login: { username: string; password: string },
    ): boolean {
      const ticket = tickets.use(id);
      if (!ticket || ticket.userId !== userId) return false;
      ticket.target.state.login = login;
      return true;
    },
  };
}
