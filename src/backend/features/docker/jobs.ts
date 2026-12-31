import { jobs } from "../../jobs/jobs.js";
import type { JobText } from "../../jobs/types.js";
import type { DockerSession } from "./sessions.js";

/**
 * Runs long Docker work (an update, a stack action) as a job, so it shows in
 * the bottom bar and keeps going when the person leaves the screen.
 */
export async function asDockerJob<T>(
  session: DockerSession,
  kind: string,
  title: JobText,
  work: () => Promise<T>,
): Promise<T> {
  const job = jobs.start({
    ownerId: session.userId,
    kind,
    featureId: "docker",
    title,
    hostIds: [session.hostId],
  });
  try {
    const result = await work();
    job.done();
    return result;
  } catch (error) {
    job.fail({ key: "jobs.detail.dockerFailed" });
    throw error;
  }
}
