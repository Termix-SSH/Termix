import { wait } from "@/lib/wait";
import {
  fileManagerApp,
  getFileManagerApiForSession,
  getSessionOrigin,
} from "./client";

/** One result, or a piece of a followed file. */
export interface TaskEvent {
  kind:
    | "file"
    | "directory"
    | "link"
    | "match"
    | "text"
    | "reset"
    | "skipped"
    | "progress";
  /** Where a byte search matched, and how far it has read. */
  offset?: number;
  at?: number;
  path?: string;
  line?: number;
  text?: string;
  data?: string;
}

export interface TaskPage<Event = TaskEvent> {
  events: Event[];
  cursor: number;
  done: boolean;
  dropped?: boolean;
  error?: string;
  truncated?: boolean;
  skipped?: boolean;
}

type Client = ReturnType<typeof getFileManagerApiForSession>;

// The server holds a poll until there is something to say.
const POLL = { timeout: 30000, __longPoll: true };

/**
 * Starts work that reports as it goes and hands each batch to onPage until it
 * ends. Aborting the signal stops it on the server too.
 */
export async function runTask<Event = TaskEvent>(
  sessionId: string,
  route: "/search" | "/follow" | "/findBytes" | "/listTree" | "/hashFiles",
  body: Record<string, unknown>,
  onPage: (page: TaskPage<Event>) => void,
  signal: AbortSignal,
): Promise<void> {
  // Starting is per protocol; polling and stopping are the same for all.
  const base = fileManagerApp().apiFor(
    getSessionOrigin(sessionId),
  ) as unknown as Client;
  const started = await getFileManagerApiForSession(sessionId).post<{
    taskId: string;
  }>(route, { sessionId, ...body });
  const { taskId } = started.data;
  const stop = () => {
    void base.post("/tasks/stop", { taskId }).catch(() => {});
  };
  if (signal.aborted) return stop();
  signal.addEventListener("abort", stop, { once: true });

  let after = 0;
  let failures = 0;
  try {
    while (!signal.aborted) {
      let page: TaskPage<Event>;
      try {
        const res = await base.post<TaskPage<Event>>(
          "/tasks/poll",
          { taskId, after },
          { ...POLL, signal },
        );
        page = res.data;
        failures = 0;
      } catch (error) {
        if (signal.aborted) return;
        const status = (error as { response?: { status?: number } }).response
          ?.status;
        if (status === 404 || ++failures >= 3) throw error;
        await wait(1000, signal);
        continue;
      }
      if (signal.aborted) return;
      after = page.cursor;
      onPage(page);
      if (page.done) return;
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
