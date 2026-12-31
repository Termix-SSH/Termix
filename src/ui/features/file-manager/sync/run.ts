/** Carries out a folder sync's plan as one job in the bottom bar. */
import { jobsStore } from "@/jobs";
import {
  cancelLocalTransfer,
  createLocalTransferId,
  downloadSessionFileToLocal,
  uploadLocalFileToSession,
} from "../api/local-transfer-api";
import { createSSHFolder, trashSSHItems } from "../api/ssh-file-operations-api";
import { ensureLocalDirectory, trashLocalPaths } from "../lib/local-files";
import { TransferSpeed } from "../lib/transfer-speed";
import {
  buildLocalDestination,
  joinRemotePath,
  runWithConcurrency,
} from "../local-transfer-utils.ts";
import { copyBytes, deleteWarning, planSync, type SyncPlan } from "./plan";
import {
  pathOn,
  readSource,
  type Scan,
  type SyncHost,
  type SyncSetup,
} from "./scan";

const DELETE_BATCH = 200;

/** Targets with a sync running, so two never write into one folder. */
const running = new Set<string>();

const targetKey = (setup: SyncSetup, host: SyncHost) =>
  setup.direction === "toHost"
    ? `${host.hostId}:${setup.remotePath}`
    : `local:${setup.localPath}`;

export function isSyncRunning(setup: SyncSetup, host: SyncHost): boolean {
  return running.has(targetKey(setup, host));
}

export interface SyncRunOptions {
  concurrency: number;
  /** Skip the trash on the host. */
  permanent?: boolean;
}

interface Failures {
  copies: number;
  deletes: number;
}

/** What of the extras is still missing from the source, read again just now. */
async function stillExtra(
  setup: SyncSetup,
  host: SyncHost,
  scan: Scan,
  signal: AbortSignal,
): Promise<SyncPlan["extras"]> {
  const now = await readSource(setup, host, signal);
  const next = planSync(now, scan.target);
  // The source went away while the copy ran, like a disk that was pulled.
  if (deleteWarning(next) === "empty" && deleteWarning(scan.plan) !== "empty") {
    throw new Error("The source is empty now");
  }
  const gone = new Set(next.extras.map((item) => item.path));
  return scan.plan.extras.filter((item) => gone.has(item.path));
}

export async function runSync(
  setup: SyncSetup,
  host: SyncHost,
  scan: Scan,
  { concurrency, permanent = false }: SyncRunOptions,
): Promise<"done" | "failed" | "stopped"> {
  const key = targetKey(setup, host);
  if (running.has(key)) return "failed";
  running.add(key);

  const { plan } = scan;
  const up = setup.direction === "toHost";
  const removing = setup.deleteExtra ? plan.extras : [];
  const controller = new AbortController();
  const { signal } = controller;
  const speed = new TransferSpeed(host.sessionId);
  const moving = new Map<string, number>();
  const failed: Failures = { copies: 0, deletes: 0 };
  let settled = 0;

  const job = jobsStore().startLocal({
    kind: "file-sync",
    title: { key: "jobs.title.syncing", params: { name: host.name } },
    hostIds: [host.hostId],
    setSpeed: (limit) => speed.set(limit),
    stop: () => {
      controller.abort();
      for (const id of moving.keys()) void cancelLocalTransfer(id);
    },
  });
  const total = copyBytes(plan);
  const report = () => {
    let done = settled;
    for (const bytes of moving.values()) done += bytes;
    job.update({ progress: { done, total, unit: "bytes" } });
  };

  const makeFolders = async () => {
    for (const folder of plan.folders) {
      signal.throwIfAborted();
      if (up) {
        const cut = folder.lastIndexOf("/");
        await createSSHFolder(
          host.sessionId,
          joinRemotePath(setup.remotePath, folder.slice(0, Math.max(0, cut))),
          folder.slice(cut + 1),
          host.hostId,
          undefined,
          setup.remotePath,
        );
      } else {
        await ensureLocalDirectory(
          buildLocalDestination(setup.localPath, folder, host.separator),
          setup.localPath,
        );
      }
    }
  };

  const copyAll = () =>
    runWithConcurrency(
      plan.copies,
      concurrency,
      async (copy) => {
        const transferId = createLocalTransferId("sync");
        moving.set(transferId, 0);
        const shared = {
          sessionId: host.sessionId,
          transferId,
          transfer: speed.id,
          keepTime: copy.modified,
          // A file that turned up since the preview is not replaced.
          overwrite: copy.replace,
          onProgress: ({ transferred }: { transferred: number }) => {
            if (!moving.has(transferId)) return;
            moving.set(transferId, transferred);
            report();
          },
        };
        try {
          if (up) {
            const cut = copy.to.lastIndexOf("/");
            await uploadLocalFileToSession({
              ...shared,
              localPath: pathOn(setup, host, "local", copy.from),
              remoteDir: joinRemotePath(
                setup.remotePath,
                copy.to.slice(0, Math.max(0, cut)),
              ),
              fileName: copy.to.slice(cut + 1),
              hostId: host.hostId,
              uploadRoot: setup.remotePath,
            });
          } else {
            await downloadSessionFileToLocal({
              ...shared,
              remotePath: pathOn(setup, host, "remote", copy.from),
              destPath: buildLocalDestination(
                setup.localPath,
                copy.to,
                host.separator,
              ),
              rootPath: setup.localPath,
              expectedSize: copy.size,
            });
          }
        } catch {
          if (!signal.aborted) failed.copies++;
        } finally {
          moving.delete(transferId);
          settled += copy.size;
          report();
        }
      },
      () => signal.aborted,
    );

  const removeExtras = async () => {
    const items = await stillExtra(setup, host, scan, signal);
    for (let i = 0; i < items.length; i += DELETE_BATCH) {
      signal.throwIfAborted();
      const batch = items.slice(i, i + DELETE_BATCH);
      const paths = batch.map((item) =>
        pathOn(setup, host, up ? "remote" : "local", item.path),
      );
      if (up) {
        const results = await trashSSHItems(host.sessionId, paths, {
          permanent,
          directories: paths.filter((_, index) => batch[index].folder),
        });
        failed.deletes += results.filter((item) => item.error).length;
      } else {
        failed.deletes += (await trashLocalPaths(paths)).failed.length;
      }
    }
  };

  try {
    await makeFolders();
    await copyAll();
    signal.throwIfAborted();
    if (failed.copies) {
      job.fail({
        key: "jobs.detail.filesFailed",
        params: { failed: failed.copies, total: plan.copies.length },
      });
      return "failed";
    }
    if (removing.length) await removeExtras();
    if (failed.deletes) {
      job.fail({
        key: "jobs.detail.syncDeletesFailed",
        params: { count: failed.deletes },
      });
      return "failed";
    }
    job.done();
    return "done";
  } catch {
    if (signal.aborted) {
      job.stopped();
      return "stopped";
    }
    job.fail({ key: "jobs.detail.syncFailed" });
    return "failed";
  } finally {
    running.delete(key);
  }
}
