import type { Request, Response, Router } from "express";
import { containerCommand } from "./container-runtime.js";
import { CONTAINER_ID_RE } from "./helpers.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import { sendFailure } from "../shared/responses.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import { runCommand } from "./stack-io.js";
import { composeBase, composeTargetOf } from "./compose-target.js";
import {
  LoginError,
  loginsFor,
  parseLoginChoice,
  pullImage,
  runWithLogins,
  type LoginChoice,
} from "./logins.js";
import {
  imageConfigOf,
  inspectContainer,
  recreateContainer,
  recreateRequest,
} from "./recreate.js";
import { registryOf } from "./registry.js";
import type { Rollbacks, Snapshot } from "./rollback.js";
import type { FeatureContext } from "../types.js";
import { shellQuote } from "../../hosts/scripts/index.js";
import { asDockerJob } from "./jobs.js";
import { SELF_REFUSAL, runsTermix } from "./self.js";

const IMAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,254}$/;
// Docker Hub counts its limit on lookups over six hours.
const CACHE_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 30 * 60 * 1000;
const PARALLEL = 4;
const RATE_LIMIT_RE = /toomanyrequests|too many requests|\b429\b/i;
/** What ps shows for a container whose image lost its tag. */
const IMAGE_ID_RE = /^(sha256:.*|[0-9a-f]{12}|[0-9a-f]{64})$/;

type UpdateStatus = "update" | "current" | "unknown" | "pinned";

interface ImageUpdate {
  status: UpdateStatus;
  /** Why the check could not tell, shown as a hint. */
  reason?: string;
}

/** The sha256 parts of a `RepoDigests` list like ["nginx@sha256:abc"]. */
export function parseRepoDigests(output: string): string[] {
  try {
    const list = JSON.parse(output.trim()) as unknown;
    if (!Array.isArray(list)) return [];
    return list
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.split("@")[1] ?? "")
      .filter((digest) => digest.startsWith("sha256:"));
  } catch {
    return [];
  }
}

export function compareDigests(local: string[], remote: string): ImageUpdate {
  const wanted = remote.trim();
  if (!wanted.startsWith("sha256:")) {
    return { status: "unknown", reason: "registry" };
  }
  if (local.length === 0) return { status: "unknown", reason: "local" };
  return { status: local.includes(wanted) ? "current" : "update" };
}

export { composeTargetOf };

interface Details {
  Id?: string;
  Name?: string;
  Image?: string;
  State?: { Running?: boolean };
  Config?: { Image?: string; Labels?: Record<string, string> };
}

interface Deps {
  ctx: FeatureContext;
  rollbacks: Rollbacks;
  sessions: DockerSessions;
  log: FeatureLogger;
  sessionOf: (req: Request, res: Response) => DockerSession | null;
  canChange: (session: DockerSession, res: Response) => Promise<boolean>;
}

export function registerUpdates(
  router: Router,
  { ctx, rollbacks, sessions, log, sessionOf, canChange }: Deps,
) {
  const cache = new ExpiringMap<ImageUpdate>(CACHE_MS, 5_000);

  /** The tool the registry lookup needs, when the host does not have it. */
  const missingTool = async (session: DockerSession) => {
    const podman = session.runtime === "podman";
    const probe = podman
      ? "command -v skopeo"
      : containerCommand(session.cli, "buildx version");
    const found = await runCommand(session, `${probe} >/dev/null 2>&1`);
    if (found.code === 0) return undefined;
    return podman ? "skopeo" : "buildx";
  };

  /** Asks the registry which digest a tag has now. */
  const askRegistry = async (
    session: DockerSession,
    image: string,
    local: string[],
  ): Promise<ImageUpdate> => {
    const remoteCommand = (env: string) =>
      session.runtime === "podman"
        ? `${env ? `${env} ` : ""}skopeo inspect --format '{{.Digest}}' docker://${shellQuote(image)}`
        : containerCommand(
            session.cli,
            `buildx imagetools inspect ${shellQuote(image)} --format '{{.Manifest.Digest}}'`,
            false,
            env,
          );
    const logins = await loginsFor(ctx, session.userId, session.hostId, [
      registryOf(image),
    ]).catch(() => []);
    const remote =
      logins.length > 0
        ? await runWithLogins(session, logins, remoteCommand)
        : await runCommand(session, `${remoteCommand("")} 2>&1`);
    if (remote.code !== 0) {
      const limit = RATE_LIMIT_RE.test(remote.output);
      return { status: "unknown", reason: limit ? "limit" : "registry" };
    }
    // Sign-in messages and warnings come on the same output as the digest.
    const digest = remote.output
      .split("\n")
      .map((line) => line.trim())
      .findLast((line) => line.startsWith("sha256:"));
    return compareDigests(local, digest ?? "");
  };

  const checkImage = async (
    session: DockerSession,
    image: string,
    missing: string | undefined,
    { refresh, limited }: { refresh: boolean; limited: Set<string> },
  ): Promise<ImageUpdate> => {
    if (!IMAGE_RE.test(image) || IMAGE_ID_RE.test(image)) {
      return { status: "pinned" };
    }
    if (image.includes("@")) return { status: "pinned" };
    const local = await runCommand(
      session,
      `${containerCommand(session.cli, `image inspect ${shellQuote(image)} --format '{{json .RepoDigests}}'`)} 2>/dev/null`,
    );
    // An image built on the host has no registry copy to compare with.
    const digests = local.code === 0 ? parseRepoDigests(local.output) : [];
    if (digests.length === 0 || image.startsWith("localhost/")) {
      return { status: "unknown", reason: "local" };
    }
    if (missing) return { status: "unknown", reason: missing };
    // With the local digests in the key, a pull or a rollback asks again.
    const key = `${session.hostId}|${image}|${digests.join()}`;
    const hit = cache.get(key);
    if (hit && !refresh) return hit;
    const registry = registryOf(image);
    const busy: ImageUpdate = { status: "unknown", reason: "limit" };
    // Once a registry says no more, asking again only makes it wait longer.
    if (limited.has(registry)) return hit ?? busy;
    const checked = await askRegistry(session, image, digests);
    if (checked.reason === "limit") limited.add(registry);
    const answer = checked.reason === "limit" && hit ? hit : checked;
    cache.set(key, answer, {
      ttlMs: checked.status === "unknown" ? RETRY_MS : CACHE_MS,
    });
    return answer;
  };

  const failed = (output: string) =>
    Object.assign(new Error("Update failed"), { output });

  /**
   * After compose could not bring the new image up, puts the old one back.
   * Says what happened, or nothing when the container was not touched.
   */
  const undo = async (
    session: DockerSession,
    snapshot: Snapshot,
  ): Promise<string> => {
    if (!(await rollbacks.finish(session, snapshot))) return "";
    const back = await rollbacks.restore(session, snapshot.name).catch(() => {
      log.warn("Could not put the old image back", {
        hostId: session.hostId,
        name: snapshot.name,
      });
      return false;
    });
    return back
      ? "\nThe container is back on its old image."
      : "\nThe old image could not be put back.";
  };

  /** Pulls and recreates one compose service, keeping the image it had. */
  const updateService = async (
    session: DockerSession,
    details: Details,
    target: NonNullable<ReturnType<typeof composeTargetOf>>,
    choice: LoginChoice | null,
  ): Promise<string> => {
    const logins = await loginsFor(
      ctx,
      session.userId,
      session.hostId,
      [registryOf(details.Config?.Image ?? "")],
      choice,
    );
    const snapshot = await rollbacks.prepare(session, details, target);
    const pulled = await runWithLogins(
      session,
      logins,
      (env) =>
        `${composeBase(session.cli, target, env)} pull ${target.service}`,
      choice?.keep,
    );
    // A stopped service gets the new image and stays stopped.
    const flags = details.State?.Running === false ? "--no-start" : "-d";
    const up =
      pulled.code === 0
        ? await runCommand(
            session,
            `${composeBase(session.cli, target)} up ${flags} ${target.service} 2>&1`,
          )
        : null;
    if (up?.code !== 0) {
      const undone = snapshot ? await undo(session, snapshot) : "";
      throw failed(pulled.output + (up?.output ?? "") + undone);
    }
    if (snapshot) await rollbacks.finish(session, snapshot);
    return pulled.output + up.output;
  };

  /** Makes a container compose does not own again, from the pulled image. */
  const recreate = async (
    session: DockerSession,
    details: Details,
  ): Promise<boolean> => {
    const image = details.Config?.Image ?? "";
    const pulled = await runCommand(
      session,
      `${containerCommand(session.cli, `image inspect ${shellQuote(image)} --format '{{.Id}}'`)} 2>&1`,
    );
    // Stop here rather than take a working container down for nothing.
    if (pulled.code !== 0) throw failed(pulled.output);
    const newId = pulled.output.trim().replace(/^sha256:/, "");
    if (newId === (details.Image ?? "").replace(/^sha256:/, "")) return false;

    const name = (details.Name ?? "").replace(/^\//, "");
    const old = await inspectContainer(session, name);
    const request = recreateRequest(
      old,
      await imageConfigOf(session, old.Image),
      image,
    );
    const snapshot = await rollbacks.prepare(session, details, null);
    try {
      await recreateContainer(session, name, request, false);
      return true;
    } finally {
      if (snapshot) await rollbacks.finish(session, snapshot);
    }
  };

  /**
   * @openapi
   * /plugin-api/docker/updates/{sessionId}:
   *   get:
   *     summary: Check for image updates
   *     description: Compares the image of every container with the registry. Results are kept for 30 minutes unless refresh is set.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: refresh
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: The update status of each image.
   *       400:
   *         description: SSH session not found or not connected.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to check for updates.
   */
  router.get("/updates/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (session.isWindows) {
      return res
        .status(400)
        .json({ error: "Updates need a Linux or macOS host" });
    }
    const refresh = req.query.refresh === "true";
    try {
      const images = await sessions.run(session, async () => {
        const listed = await runCommand(
          session,
          `${containerCommand(session.cli, "ps -a --format '{{.Image}}'")} 2>/dev/null`,
        );
        if (listed.code !== 0) throw new Error("Could not list containers");
        const names = [
          ...new Set(
            listed.output
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
          ),
        ];
        const result: Record<string, ImageUpdate> = {};
        const missing = names.length ? await missingTool(session) : undefined;
        const queue = [...names];
        const limited = new Set<string>();
        const worker = async () => {
          for (let image = queue.shift(); image; image = queue.shift()) {
            result[image] = await checkImage(session, image, missing, {
              refresh,
              limited,
            }).catch((): ImageUpdate => ({
              status: "unknown",
              reason: "registry",
            }));
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(PARALLEL, names.length) }, worker),
        );
        return result;
      });
      res.json({ checkedAt: Date.now(), images });
    } catch (error) {
      log.error("Failed to check for updates", error, {
        hostId: session.hostId,
      });
      sendFailure(res, error, "Failed to check for updates");
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/updates/{sessionId}/{containerId}:
   *   post:
   *     summary: Update a container
   *     description: For a compose container, pulls its image and recreates the service. For any other container, pulls the image, and with recreate also makes the container again with the same settings. The old image is kept so the container can go back.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               recreate:
   *                 type: boolean
   *               login:
   *                 type: object
   *                 description: A registry login for the pull, a saved credentialId or a username and password.
   *     responses:
   *       200:
   *         description: The image was pulled, and the container recreated when it is a compose service or recreate is set.
   *       400:
   *         description: SSH session not found or not connected.
   *       404:
   *         description: Container not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: The update failed.
   */
  router.post("/updates/:sessionId/:containerId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (!(await canChange(session, res))) return;
    const containerId = String(req.params.containerId);
    if (!CONTAINER_ID_RE.test(containerId)) {
      return res.status(400).json({ error: "Invalid container ID" });
    }
    if (session.isWindows) {
      return res
        .status(400)
        .json({ error: "Updates need a Linux or macOS host" });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const choice = parseLoginChoice(body.login);
    try {
      const outcome = await sessions.run(session, () =>
        asDockerJob(
          session,
          "docker-update",
          {
            key: "jobs.title.dockerUpdate",
            params: { name: containerId.slice(0, 12) },
          },
          async () => {
            const inspected = await runCommand(
              session,
              `${containerCommand(session.cli, `inspect ${containerId}`)} 2>&1`,
            );
            if (inspected.code !== 0) return { missing: true as const };
            const [details = {}] = JSON.parse(inspected.output) as Details[];
            const replaces =
              !!composeTargetOf(details.Config?.Labels) ||
              body.recreate === true;
            if (replaces && runsTermix(details.Id))
              throw new Error(SELF_REFUSAL);
            const image = details.Config?.Image ?? "";
            const target = composeTargetOf(details.Config?.Labels);
            log.info("Docker container update", {
              hostId: session.hostId,
              containerId,
              compose: !!target,
            });

            let output = "";
            let recreated = !!target;
            if (target) {
              output = await updateService(session, details, target, choice);
            } else {
              if (!IMAGE_RE.test(image))
                throw new Error("Image cannot be pulled");
              output = await pullImage(ctx, session, image, choice);
              if (body.recreate === true) {
                recreated = await recreate(session, details);
              }
            }
            return { missing: false as const, recreated, output };
          },
        ),
      );
      if (outcome.missing) {
        return res
          .status(404)
          .json({ error: "Container not found", code: "CONTAINER_NOT_FOUND" });
      }
      res.json({
        success: true,
        recreated: outcome.recreated,
        output: outcome.output,
      });
    } catch (error) {
      if (error instanceof LoginError) {
        return res.status(error.status).json({ error: error.message });
      }
      const output = (error as { output?: string }).output;
      if (output !== undefined) {
        return res
          .status(422)
          .json({ error: output.trim() || "Update failed", output });
      }
      log.error("Failed to update container", error, {
        hostId: session.hostId,
        containerId,
      });
      sendFailure(res, error, "Failed to update container");
    }
  });
}
