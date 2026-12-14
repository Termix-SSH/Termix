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
function installCloseGuard(store: JobsStore): void {
  if (guardInstalled || typeof window === "undefined") return;
  guardInstalled = true;
  window.addEventListener("beforeunload", (event) => {
    if (!store.hasLocalRunning()) return;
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
    installCloseGuard(shared);
  }
  return shared;
}

export function useAppJobs(): ClientJob[] {
  return useJobs(jobsStore());
}

/** One job, for the button or row that started it. */
export function useAppJob(id: string | null | undefined) {
  return useJob(jobsStore(), id);
}
