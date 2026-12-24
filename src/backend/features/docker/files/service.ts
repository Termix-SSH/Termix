// What the Files screen asks for when it opens a container, a volume or an
// image: the "docker.files" service. The registry has already checked
// docker.use for the user; the Docker session has to be theirs.
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { shellQuote } from "../../../hosts/scripts/index.js";
import type { RemoteFs } from "../../file-manager/remote-fs/types.js";
import { RemoteStopError } from "../../file-manager/remote-fs/limits.js";
import type { FeatureContext } from "../../types.js";
import { containerCommand } from "../docker-cli.js";
import type { DockerSession, DockerSessions } from "../sessions.js";
import {
  createContainerFs,
  HELPER_LABEL,
  type TargetKind,
} from "./container-fs.js";
import { captureHost } from "./exec.js";

export interface DockerFilesService {
  open(
    fields: Record<string, string>,
  ): Promise<{ fs: RemoteFs; hostId: number }>;
}

const TARGETS: Record<TargetKind, RegExp> = {
  container: /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
  volume: /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
  image: /^[a-zA-Z0-9][a-zA-Z0-9_.\-/:@]*$/,
};

const INSPECT: Record<TargetKind, string> = {
  container: "container inspect",
  volume: "volume inspect",
  image: "image inspect",
};

const MISSING: Record<TargetKind, string> = {
  container: "The container no longer exists",
  volume: "The volume no longer exists",
  image: "The image is no longer on the host",
};

export const NO_HELPER_IMAGE =
  "No image on this host can read the volume. Pull busybox first";

/** A small image to make a helper from, from `docker images` lines. */
export function pickHelperImage(output: string): string | null {
  const images = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => TARGETS.image.test(line) && !line.includes("<none>"));
  const small = (name: string) =>
    images.find((image) =>
      new RegExp(`^(docker\\.io/(library/)?)?${name}:`).test(image),
    );
  return small("busybox") ?? small("alpine") ?? images[0] ?? null;
}

export function createDockerFilesService(
  ctx: FeatureContext,
  sessions: DockerSessions,
): DockerFilesService {
  const run = (session: DockerSession, args: string) =>
    captureHost(session, containerCommand(session.cli, args));

  return {
    open: async (fields) => {
      const userId = ctx.currentActor() ?? "";
      const session = sessions.get(fields.dockerSessionId ?? "", userId);
      if (!session) {
        throw new RemoteStopError("The Docker session has ended");
      }
      if (session.isWindows) {
        throw new RemoteStopError(
          "Browsing files is not supported on Windows hosts",
        );
      }
      const kind = fields.kind as TargetKind;
      const name = fields.target ?? "";
      if (!Object.hasOwn(TARGETS, kind) || !TARGETS[kind].test(name)) {
        throw new RemoteStopError("That is not a container, volume or image");
      }

      return sessions.run(session, async () => {
        const found = await run(
          session,
          `${INSPECT[kind]} --format '{{.Id}}{{.Name}}' ${shellQuote(name)}`,
        );
        // A volume has no .Id, which the template reports on stderr only.
        if (found.code !== 0 && /no such/i.test(found.stderr)) {
          throw new RemoteStopError(MISSING[kind]);
        }

        let helperImage: string | undefined;
        if (kind === "volume") {
          const list = await run(
            session,
            "images --format '{{.Repository}}:{{.Tag}}'",
          );
          if (list.code !== 0) {
            throw new RemoteStopError("Docker could not list its images");
          }
          helperImage = pickHelperImage(list.stdout) ?? undefined;
          if (!helperImage) throw new RemoteStopError(NO_HELPER_IMAGE);
        }
        // Helpers left behind by a dropped connection.
        if (kind !== "container") {
          await run(
            session,
            `container prune -f --filter label=${HELPER_LABEL} --filter until=1h`,
          ).catch(() => {});
        }

        const fs = createContainerFs({
          session,
          target: { kind, name },
          helperImage,
          alive: () => sessions.get(session.id, userId) === session,
          touch: () => sessions.touch(session),
          canWrite: async () =>
            (await ctx.hosts.checkAccess(session.hostId, "edit")).hasAccess,
          spoolDir: async () => {
            const dir = path.join(await ctx.files.dataDir(), "uploads");
            await mkdir(dir, { recursive: true, mode: 0o700 });
            return dir;
          },
        });
        return { fs, hostId: session.hostId };
      });
    },
  };
}
