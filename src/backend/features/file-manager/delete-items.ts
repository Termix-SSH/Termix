import { jobs } from "../../jobs/jobs.js";
import type { JobHandle } from "../../jobs/types.js";
import type { FeatureContext } from "../types.js";
import { removePermanently } from "./permanent-delete.js";
import { getSessionSftp, type SSHSession } from "./session.js";
import { purgeExpiredTrash } from "./trash-retention.js";
import { moveManyToTrash } from "./trash-service.js";

const MAX_BATCH = 500;
const MAX_IN_BACKGROUND = 100_000;
// 100 moves in flight finished with no failures on the test host; 16 leaves
// headroom for servers that cap in-flight SFTP requests.
const TRASH_CONCURRENCY = 16;

interface DeletePlan {
  paths: string[];
  directories: Set<unknown>;
  permanent: boolean;
  background: boolean;
}

interface DeleteResult {
  path: string;
  error?: string;
  needsSudo?: boolean;
}

/** What a request asks to delete, or why it can't be. */
export function readDeletePlan(
  body: Record<string, unknown> | undefined,
): DeletePlan | string {
  const background = body?.background === true;
  const limit = background ? MAX_IN_BACKGROUND : MAX_BATCH;
  const paths = body?.paths;
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    paths.length > limit ||
    !paths.every((path) => typeof path === "string" && path)
  )
    return `paths must be 1 to ${limit} non-empty strings`;
  return {
    paths: [...new Set(paths as string[])],
    directories: new Set(
      Array.isArray(body?.directories) ? body.directories : [],
    ),
    permanent: body?.permanent === true,
    background,
  };
}

function startJob(
  ctx: FeatureContext,
  session: SSHSession,
  { permanent, paths }: DeletePlan,
  stop: () => void,
): JobHandle {
  return jobs.start({
    ownerId: ctx.currentActor()!,
    featureId: "file-manager",
    kind: "file-delete",
    hostIds: session.hostId ? [session.hostId] : [],
    title: {
      key: permanent ? "jobs.title.deleting" : "jobs.title.trashing",
      params: { count: paths.length },
    },
    stop,
  });
}

/** Deletes in batches. Each item succeeds or fails on its own. */
export async function deleteItems(
  ctx: FeatureContext,
  session: SSHSession,
  plan: DeletePlan,
  cancelledByUser: () => boolean,
): Promise<{ results: DeleteResult[]; cancelled: boolean }> {
  const { paths, directories, permanent } = plan;
  let stopped = false;
  const cancelled = () => stopped || cancelledByUser();
  const job = plan.background
    ? startJob(ctx, session, plan, () => {
        stopped = true;
      })
    : null;
  session.activeOperations++;
  try {
    const sftp = permanent ? null : await getSessionSftp(session);
    const results: DeleteResult[] = [];
    for (let index = 0; index < paths.length; index += MAX_BATCH) {
      const batch = paths.slice(index, index + MAX_BATCH);
      results.push(
        ...(sftp
          ? await moveManyToTrash(sftp, batch, TRASH_CONCURRENCY, cancelled)
          : await removePermanently(
              session,
              batch.map((path) => ({
                path,
                isDirectory: directories.has(path),
              })),
              cancelled,
            )),
      );
      job?.update({
        progress: { done: results.length, total: paths.length, unit: "items" },
        percent: (100 * results.length) / paths.length,
      });
    }
    if (sftp) purgeExpiredTrash(ctx, session, sftp);
    if (cancelled()) job?.stopped();
    else if (results.some((item) => item.error))
      job?.fail({ key: "jobs.detail.deleteFailed" });
    else job?.done();
    return { results, cancelled: cancelled() };
  } catch (error) {
    job?.fail({ key: "jobs.detail.deleteFailed" });
    throw error;
  } finally {
    session.activeOperations--;
  }
}
