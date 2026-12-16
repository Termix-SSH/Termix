import { authApi } from "@/main-axios";
import { userEventsClient } from "@/lib/user-events";
import type { PublicJob } from "../../types/jobs/types.js";
import {
  createJobsStore,
  useJob,
  useJobs,
  type ClientJob,
  type JobsStore,
} from "./store";

export type { ClientJob, JobsStore, LocalJobHandle } from "./store";
export { isJobEnded } from "./store";

let shared: JobsStore | null = null;
let guardInstalled = false;

/** Warns before the tab closes while an upload from this computer runs. */
function installCloseGuard(): void {
  if (guardInstalled || typeof window === "undefined") return;
  guardInstalled = true;
  window.addEventListener("beforeunload", (event) => {
    if (!shared?.hasLocalRunning()) return;
    event.preventDefault();
    event.returnValue = "";
    return "";
  });
}

/** The window's one jobs store. */
export function jobsStore(): JobsStore {
  if (!shared) {
    shared = createJobsStore({
      events: userEventsClient(),
      api: {
        list: async () =>
          (await authApi.get<{ jobs: PublicJob[] }>("/jobs")).data.jobs,
        act: async (id, action) => {
          await authApi.post(`/jobs/${encodeURIComponent(id)}/${action}`);
        },
      },
    });
    installCloseGuard();
  }
  return shared;
}

export async function asLocalJob<T>(
  titleKey: string,
  work: () => Promise<T>,
): Promise<T> {
  const job = jobsStore().startLocal({
    kind: titleKey,
    title: { key: titleKey },
  });
  try {
    const result = await work();
    job.done();
    return result;
  } catch (error) {
    job.fail();
    throw error;
  }
}

export function useAppJobs(): ClientJob[] {
  return useJobs(jobsStore());
}

/** One job, for the button or row that started it. */
export function useAppJob(id: string | null | undefined) {
  return useJob(jobsStore(), id);
}

/** A new sign-in gets its own event subscription and history. */
export function attachAccountJobs() {
  const store = jobsStore();
  store.start();
  return () => {
    store.stop();
  };
}
