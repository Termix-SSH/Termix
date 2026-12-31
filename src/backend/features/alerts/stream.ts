import type { Request, Response } from "express";
import { bindStream } from "../../auth/socket-sessions.js";
import { userEvents, type UserEvents } from "../../http/user-events.js";

export const ALERTS_TOPIC = "alerts";

/**
 * New alerts reach the browser the moment they are stored, over core's one
 * event stream. /plugin-api/alerts/stream stays for linked
 * desktops and the alerts page of phone apps 2.1 and 2.2.
 */
export function createAlertStream(hub: UserEvents = userEvents) {
  return {
    async open(
      req: Request,
      res: Response,
      userId: string,
      hello: unknown,
    ): Promise<void> {
      bindStream(req, res);
      await hub.open(req, res, userId, [ALERTS_TOPIC], { skipHello: true });
      try {
        res.write(`event: unread\ndata: ${JSON.stringify(hello)}\n\n`);
      } catch {
        // Closed already.
      }
    },

    /** Users with at least one stream open. */
    users(): string[] {
      return hub.users(ALERTS_TOPIC);
    },

    publish(userId: string, event: string, data: unknown): void {
      hub.publish(userId, ALERTS_TOPIC, event, data);
    },

    closeAll(): void {
      hub.closeTopic(ALERTS_TOPIC);
    },
  };
}

export type AlertStream = ReturnType<typeof createAlertStream>;
