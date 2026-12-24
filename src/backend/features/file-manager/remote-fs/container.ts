import type { DockerFilesService } from "../../docker/files/service.js";
import type { FeatureContext } from "../../types.js";
import { RemoteStopError } from "./limits.js";
import type { SessionProtocol } from "./types.js";

/** Files in a container, a volume or an image, which the Docker feature reads. */
export function containerProtocol(ctx: FeatureContext): SessionProtocol {
  return {
    id: "container",
    label: "Container files",
    openSession: async (fields) => {
      if (!ctx.services.providers("docker.files").length) {
        throw new RemoteStopError("Docker is turned off");
      }
      return ctx.services.get<DockerFilesService>("docker.files").open(fields);
    },
  };
}
