import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { PICTURE_EVENT, pictureType } from "../../auth/profile-picture.js";
import { createCurrentUserPictureRepository } from "../../database/repositories/factory.js";
import { userEvents } from "../../http/user-events.js";
import { authLogger } from "../../logging/logger.js";

/**
 * Profile pictures from single sign-on. Every signed in user can already list
 * every other user (share pickers), so any of them may see these.
 */
export function registerUserPictureRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/pictures:
   *   get:
   *     summary: Who has a profile picture
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: The caller's id, whether their own picture is shown (null when they have none), and a version tag for each user with a shown picture.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 userId:
   *                   type: string
   *                 shown:
   *                   type: boolean
   *                   nullable: true
   *                 pictures:
   *                   type: object
   *                   additionalProperties:
   *                     type: string
   *       500:
   *         description: Failed to list pictures.
   */
  router.get(
    "/pictures",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        const rows = await createCurrentUserPictureRepository().list();
        res.json({
          userId,
          shown: rows.find((row) => row.userId === userId)?.shown ?? null,
          pictures: Object.fromEntries(
            rows
              .filter((row) => row.shown)
              .map((row) => [row.userId, row.etag]),
          ),
        });
      } catch (error) {
        authLogger.error("Failed to list profile pictures", error);
        res.status(500).json({ error: "Failed to list pictures" });
      }
    },
  );

  /**
   * @openapi
   * /users/{userId}/picture:
   *   get:
   *     summary: A user's profile picture
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: userId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: A small JPEG, PNG, GIF or WebP image.
   *         content:
   *           image/*:
   *             schema:
   *               type: string
   *               format: binary
   *       304:
   *         description: The copy the caller has is current.
   *       404:
   *         description: The user has no picture, or does not show it.
   */
  router.get(
    "/:userId/picture",
    authenticateJWT,
    async (req: Request, res: Response) => {
      try {
        const picture = await createCurrentUserPictureRepository().findByUserId(
          String(req.params.userId),
        );
        if (!picture?.shown) {
          return res.status(404).json({ error: "No picture" });
        }
        const image = Buffer.from(picture.data, "base64");
        res.set({
          "Content-Type": pictureType(image),
          "X-Content-Type-Options": "nosniff",
          // Asked again each time, so a changed or hidden one shows at once.
          "Cache-Control": "private, no-cache",
          ETag: `"${picture.etag}"`,
        });
        res.send(image);
      } catch (error) {
        authLogger.error("Failed to read a profile picture", error);
        res.status(500).json({ error: "Failed to read the picture" });
      }
    },
  );

  /**
   * @openapi
   * /users/me/picture:
   *   put:
   *     summary: Show or hide the caller's own picture
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [shown]
   *             properties:
   *               shown:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: shown must be true or false.
   *       404:
   *         description: The caller has no picture.
   */
  router.put(
    "/me/picture",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const shown = (req.body as { shown?: unknown } | undefined)?.shown;
      if (typeof shown !== "boolean") {
        return res.status(400).json({ error: "shown must be true or false" });
      }
      try {
        const saved = await createCurrentUserPictureRepository().setShown(
          userId,
          shown,
        );
        if (!saved) return res.status(404).json({ error: "No picture" });
        userEvents.publishAll(userId, PICTURE_EVENT, {});
        res.json({ success: true });
      } catch (error) {
        authLogger.error("Failed to save the picture choice", error);
        res.status(500).json({ error: "Failed to save" });
      }
    },
  );
}
