// Going back to the image a container had before an update. The old image is
// tagged so no prune removes it, and kept until the person says the new one is
// fine, or for 14 days.
import { createHash } from "node:crypto";
import type { Request, Response, Router } from "express";
import { shellQuote } from "../../hosts/scripts/index.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureLogger } from "../shared/logger.js";
import { sendFailure } from "../shared/responses.js";
import type { FeatureContext } from "../types.js";
import { composeBase, type ComposeTarget } from "./compose-target.js";
import { containerCommand } from "./docker-cli.js";
import { CONTAINER_ID_RE } from "./helpers.js";
import { asDockerJob } from "./jobs.js";
import { LoginError, pullImage } from "./logins.js";
import {
  imageConfigOf,
  inspectContainer,
  recreateContainer,
  recreateRequest,
  type ContainerInspect,
} from "./recreate.js";
import { rollbackTag } from "./rollback-tags.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import { runCommand } from "./stack-io.js";
import type { Rollback } from "../../../types/docker-disk.js";
import { SELF_REFUSAL, runsTermix } from "./self.js";

export type { Rollback };

export const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const DIGEST_RE = /^[a-z0-9][a-zA-Z0-9._\-/:]{0,254}@sha256:[0-9a-f]{64}$/;

/** What is saved in clear, enough to list it. */
interface Stored {
  name: string;
  ref: string;
  imageId: string;
  compose: boolean;
  at: number;
  /** Sealed, since a container's settings hold env values. */
  data: string;
}

interface Kept {
  digests: string[];
  compose: ComposeTarget | null;
  running: boolean;
  /** Only for a container that compose does not own. */
  inspect?: ContainerInspect;
  imageConfig?: Record<string, unknown>;
}

export interface Snapshot {
  name: string;
  ref: string;
  imageId: string;
  tag: string;
  kept: Kept;
}

const prefixOf = (hostId: number) => `rollback:${hostId}:`;

function keyOf(hostId: number, name: string): string {
  const key = `${prefixOf(hostId)}${name}`;
  if (key.length <= 128) return key;
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 40);
  return `${prefixOf(hostId)}#${hash}`;
}

type Session = Pick<
  DockerSession,
  "client" | "cli" | "hostId" | "userId" | "runtime"
>;

export function createRollbacks(ctx: FeatureContext, log: FeatureLogger) {
  const run = (session: Session, args: string) =>
    runCommand(session, `${containerCommand(session.cli, args)} 2>&1`);

  const stored = async (
    hostId: number,
    name: string,
  ): Promise<Stored | null> => {
    const value = (await ctx.kv.get(keyOf(hostId, name))) as Stored | null;
    return value && value.name === name ? value : null;
  };

  const untag = (session: Session, tag: string) =>
    run(session, `image rm ${shellQuote(tag)}`).catch(() => null);

  const forget = async (session: Session, name: string): Promise<boolean> => {
    const found = await stored(session.hostId, name);
    if (!found) return false;
    await untag(session, rollbackTag(name, found.imageId));
    await ctx.kv.delete(keyOf(session.hostId, name));
    return true;
  };

  /**
   * Keeps what an update is about to replace. `details` is the CLI's inspect
   * of the container. Null when there is nothing to keep.
   */
  const prepare = async (
    session: Session,
    details: {
      Name?: string;
      Image?: string;
      State?: { Running?: boolean };
      Config?: { Image?: string };
    },
    compose: ComposeTarget | null,
  ): Promise<Snapshot | null> => {
    const name = (details.Name ?? "").replace(/^\//, "");
    const ref = details.Config?.Image ?? "";
    const imageId = details.Image ?? "";
    if (!CONTAINER_ID_RE.test(name) || !imageId || !ref) return null;
    if (ref.includes("@") || ref.startsWith("sha256:")) return null;
    const tag = rollbackTag(name, imageId);
    const tagged = await run(
      session,
      `image tag ${shellQuote(imageId)} ${shellQuote(tag)}`,
    );
    if (tagged.code !== 0) {
      log.warn("Could not keep the old image", {
        hostId: session.hostId,
        name,
      });
      return null;
    }
    const digests = await run(
      session,
      `image inspect ${shellQuote(imageId)} --format '{{json .RepoDigests}}'`,
    );
    let list: string[] = [];
    try {
      list = (JSON.parse(digests.output.trim()) as string[]).filter((item) =>
        DIGEST_RE.test(item),
      );
    } catch {
      // A locally built image has none.
    }
    const kept: Kept = {
      digests: list,
      compose,
      running: details.State?.Running === true,
    };
    if (!compose) {
      kept.inspect = await inspectContainer(session, name);
      kept.imageConfig = await imageConfigOf(session, imageId);
    }
    return { name, ref, imageId, tag, kept };
  };

  /**
   * Saves the snapshot when the container now runs another image or is gone.
   * Else the old tag is dropped again. True when it was saved.
   */
  const finish = async (
    session: Session,
    snapshot: Snapshot,
  ): Promise<boolean> => {
    const now = await run(
      session,
      `inspect --format '{{.Image}}' ${snapshot.name}`,
    );
    const changed = now.code !== 0 || now.output.trim() !== snapshot.imageId;
    const before = await stored(session.hostId, snapshot.name);
    // The old image is still in place, also after a failed update, so there is
    // nothing to go back from. An earlier record may still need the tag.
    if (!changed) {
      if (before?.imageId !== snapshot.imageId) {
        await untag(session, snapshot.tag);
      }
      return false;
    }
    const value: Stored = {
      name: snapshot.name,
      ref: snapshot.ref,
      imageId: snapshot.imageId,
      compose: !!snapshot.kept.compose,
      at: Date.now(),
      data: await ctx.secrets.seal(JSON.stringify(snapshot.kept)),
    };
    await ctx.kv.set(keyOf(session.hostId, snapshot.name), value);
    if (before && before.imageId !== snapshot.imageId) {
      await untag(session, rollbackTag(snapshot.name, before.imageId));
    }
    return true;
  };

  /** What this host can go back to. Old ones are dropped on the way. */
  const list = async (session: Session): Promise<Rollback[]> => {
    const prefix = prefixOf(session.hostId);
    const out: Rollback[] = [];
    for (const key of await ctx.kv.list()) {
      if (!key.startsWith(prefix)) continue;
      const value = (await ctx.kv.get(key)) as Stored | null;
      if (!value?.name) continue;
      if (value.at + KEEP_MS < Date.now()) {
        await forget(session, value.name);
        continue;
      }
      out.push({
        name: value.name,
        image: value.ref,
        oldImage: value.imageId.replace(/^sha256:/, "").slice(0, 12),
        compose: value.compose,
        updatedAt: value.at,
        expiresAt: value.at + KEEP_MS,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };

  const hasImage = async (session: Session, ref: string) =>
    (await run(session, `image inspect ${shellQuote(ref)} --format '{{.Id}}'`))
      .code === 0;

  const restore = async (session: Session, name: string): Promise<boolean> => {
    const found = await stored(session.hostId, name);
    if (!found) return false;
    const opened = await ctx.secrets.unseal(found.data);
    if (!opened) throw new Error("The saved settings can't be read");
    const kept = JSON.parse(opened) as Kept;
    const current = await run(session, `inspect --format '{{.Id}}' ${name}`);
    if (current.code === 0 && runsTermix(current.output.trim())) {
      throw new Error(SELF_REFUSAL);
    }

    if (!(await hasImage(session, found.imageId))) {
      const digest = kept.digests[0];
      if (digest) await pullImage(ctx, session, digest);
      if (!(await hasImage(session, found.imageId))) {
        throw new Error("The old image is gone and can't be pulled again");
      }
    }
    const tagged = await run(
      session,
      `image tag ${shellQuote(found.imageId)} ${shellQuote(found.ref)}`,
    );
    if (tagged.code !== 0) throw new Error(tagged.output.trim());

    if (kept.compose) {
      const flags = kept.running ? "-d" : "--no-start";
      const up = await runCommand(
        session,
        `${composeBase(session.cli, kept.compose)} up ${flags} --no-deps --force-recreate ${kept.compose.service} 2>&1`,
      );
      if (up.code !== 0) throw new Error(up.output.trim());
      const now = await run(session, `inspect --format '{{.Image}}' ${name}`);
      if (now.code === 0 && now.output.trim() !== found.imageId) {
        throw new Error(
          "The compose file now names a different image. Set it back there, then deploy.",
        );
      }
    } else if (kept.inspect && kept.imageConfig) {
      await recreateContainer(
        session,
        name,
        recreateRequest(kept.inspect, kept.imageConfig, found.ref),
        kept.running,
      );
    } else {
      throw new Error("The saved settings are incomplete");
    }
    await forget(session, name);
    return true;
  };

  return { prepare, finish, list, restore, forget };
}

export type Rollbacks = ReturnType<typeof createRollbacks>;

interface Deps {
  rollbacks: Rollbacks;
  sessions: DockerSessions;
  log: FeatureLogger;
  sessionOf: (req: Request, res: Response) => DockerSession | null;
  canChange: (session: DockerSession, res: Response) => Promise<boolean>;
}

export function registerRollbackRoutes(
  router: Router,
  { rollbacks, sessions, log, sessionOf, canChange }: Deps,
): void {
  const named = (req: Request, res: Response): string | null => {
    const name = String(req.params.containerName);
    if (CONTAINER_ID_RE.test(name)) return name;
    res.status(400).json({ error: "Invalid container name" });
    return null;
  };

  /**
   * @openapi
   * /plugin-api/docker/rollbacks/{sessionId}:
   *   get:
   *     summary: List containers that can go back
   *     description: Containers updated in the last 14 days whose old image is still kept.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The containers and their old images.
   *       400:
   *         description: SSH session not found or not connected.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to list.
   */
  router.get("/rollbacks/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (session.isWindows) return res.json({ rollbacks: [] });
    try {
      res.json({
        rollbacks: await sessions.run(session, () => rollbacks.list(session)),
      });
    } catch (error) {
      log.error("Failed to list old images", error, { hostId: session.hostId });
      sendFailure(res, error, "Failed to list old images");
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/rollbacks/{sessionId}/{containerName}/restore:
   *   post:
   *     summary: Go back to the previous image
   *     description: Makes the container again from the image it had before its last update. Data in volumes is not rolled back. Needs edit access to the host.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerName
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The container runs its old image again.
   *       400:
   *         description: Bad name, or SSH session not found.
   *       403:
   *         description: No edit access to this host.
   *       404:
   *         description: Nothing kept for this container.
   *       422:
   *         description: The runtime refused.
   */
  router.post(
    "/rollbacks/:sessionId/:containerName/restore",
    async (req, res) => {
      const session = sessionOf(req, res);
      if (!session) return;
      if (!(await canChange(session, res))) return;
      const name = named(req, res);
      if (!name) return;
      try {
        const done = await sessions.run(session, () =>
          asDockerJob(
            session,
            "docker-restore",
            { key: "jobs.title.dockerRestore", params: { name } },
            () => rollbacks.restore(session, name),
          ),
        );
        if (!done) {
          return res.status(404).json({ error: "Nothing kept for this" });
        }
        log.info("Docker container went back", {
          hostId: session.hostId,
          name,
        });
        res.json({ success: true });
      } catch (error) {
        if (error instanceof LoginError) {
          return res.status(error.status).json({ error: error.message });
        }
        log.warn("Could not go back", { hostId: session.hostId, name });
        res.status(422).json({
          success: false,
          error: getErrorMessage(error, "Could not go back"),
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/docker/rollbacks/{sessionId}/{containerName}:
   *   delete:
   *     summary: Keep the update
   *     description: Forgets the previous image of a container, so a prune can remove it. Needs edit access to the host.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerName
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Forgotten.
   *       400:
   *         description: Bad name, or SSH session not found.
   *       403:
   *         description: No edit access to this host.
   *       404:
   *         description: Nothing kept for this container.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to forget it.
   */
  router.delete("/rollbacks/:sessionId/:containerName", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (!(await canChange(session, res))) return;
    const name = named(req, res);
    if (!name) return;
    try {
      const done = await sessions.run(session, () =>
        rollbacks.forget(session, name),
      );
      if (!done) {
        return res.status(404).json({ error: "Nothing kept for this" });
      }
      res.json({ success: true });
    } catch (error) {
      log.error("Failed to forget the old image", error, {
        hostId: session.hostId,
      });
      sendFailure(res, error, "Failed to forget the old image");
    }
  });
}
