/**
 * The signed "mark as read" link. No login: the signature is the key. Opening
 * it only shows a button, since chat apps fetch links to preview them.
 */

import type { Request, Response, Router } from "express";
import type { ReadLinks } from "./read-link.js";
import type { AlertsRepository } from "./repository.js";
import type { AlertStream } from "./stream.js";

export const READ_PATH = "/read/:token";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(title: string, detail: string, button: boolean): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Termix</title>
<style>
:root { color-scheme: light dark; }
body { font: 15px system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; }
main { max-width: 24rem; padding: 1.5rem; text-align: center; }
button { font: inherit; padding: 0.5rem 1.25rem; cursor: pointer; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(detail)}</p>
${button ? '<form method="post"><button type="submit">Mark as read</button></form>' : ""}
</main>
</body>
</html>`;
}

export function registerReadRoutes(
  router: Router,
  {
    repository,
    readLinks,
    stream,
  }: {
    repository: AlertsRepository;
    readLinks: ReadLinks;
    stream: AlertStream;
  },
): void {
  const find = async (req: Request) => {
    const named = await readLinks.verify(String(req.params.token));
    const item = named
      ? await repository.getItem(named.userId, named.itemId)
      : null;
    return named && item ? { userId: named.userId, item } : null;
  };

  const answer = (res: Response, status: number, html: string) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.status(status).type("html").send(html);
  };

  const gone = (res: Response) =>
    answer(
      res,
      404,
      page("Link not valid", "It expired or the alert is gone.", false),
    );

  /**
   * @openapi
   * /plugin-api/alerts/read/{token}:
   *   get:
   *     summary: Show the alert a signed link names
   *     description: No login. Shows a page with a button and changes nothing.
   *     tags:
   *       - Alerts
   *     security: []
   *     parameters:
   *       - in: path
   *         name: token
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The page.
   *       404:
   *         description: A forged or expired link.
   */
  router.get(READ_PATH, async (req: Request, res: Response) => {
    const found = await find(req);
    if (!found) return gone(res);
    answer(
      res,
      200,
      found.item.readAt
        ? page("Already read", found.item.title, false)
        : page("Unread alert", found.item.title, true),
    );
  });

  /**
   * @openapi
   * /plugin-api/alerts/read/{token}:
   *   post:
   *     summary: Mark the alert a signed link names as read
   *     description: No login. Stops its repeats.
   *     tags:
   *       - Alerts
   *     security: []
   *     parameters:
   *       - in: path
   *         name: token
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Marked read.
   *       404:
   *         description: A forged or expired link.
   */
  router.post(READ_PATH, async (req: Request, res: Response) => {
    const found = await find(req);
    if (!found) return gone(res);
    const { userId, item } = found;
    await repository.setRead(userId, [item.id], true);
    stream.publish(userId, "read", { ids: [item.id], read: true });
    stream.publish(userId, "unread", {
      count: await repository.unreadCount(userId),
    });
    stream.publish(userId, "item", {
      ...item,
      readAt: new Date().toISOString(),
    });
    answer(res, 200, page("Marked as read", item.title, false));
  });
}
