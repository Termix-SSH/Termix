/** Following a growing file, as a task. */
import { StringDecoder } from "node:string_decoder";
import { shellQuote } from "../../../types/shell-quote.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import { NoShellError, runStreamScript } from "./run-script.js";
import { stoppableScript } from "./search-scripts.js";
import type { SSHSession } from "./session.js";
import type { TaskHandle } from "./tasks.js";

const FIRST_LINES = 500;
const FIRST_BYTES = 64 * 1024;
const MAX_STEP = 1024 * 1024;
const HEAD_BYTES = 64;
const MAX_FAILURES = 30;

/**
 * The status line and then whatever tail prints. tail -F keeps going when the
 * file is rotated or replaced.
 */
export function followWork(file: string): string {
  const quoted = shellQuote(file);
  return `if [ ! -e ${quoted} ]; then printf 'missing\\n'
elif [ -d ${quoted} ]; then printf 'directory\\n'
elif [ ! -r ${quoted} ]; then printf 'denied\\n'
else printf 'ok\\n'; exec tail -n ${FIRST_LINES} -F -- ${quoted} 2>/dev/null
fi`;
}

/** Splits the status line off the front of the output. */
export function followOutput(
  onStatus: (status: string) => void,
  onText: (text: string) => void,
) {
  const decoder = new StringDecoder("utf8");
  let head: string | null = "";
  return (chunk: Buffer) => {
    let text = decoder.write(chunk);
    if (head !== null) {
      head += text;
      const end = head.indexOf("\n");
      if (end < 0) return;
      const status = head.slice(0, end);
      text = head.slice(end + 1);
      head = null;
      onStatus(status);
    }
    if (text) onText(text);
  };
}

/** How much of the file is there and a way to read a part of it. */
export interface FollowSource {
  size(): Promise<number>;
  /** Bytes from start up to about end; more when the file has grown. */
  read(start: number, end: number): Promise<Buffer>;
  /** The first bytes, where reading them alone is cheap. */
  head?(length: number): Promise<Buffer>;
}

const emitText = (task: TaskHandle, data: string) => {
  if (data) task.emit({ kind: "text", data }, data.length * 2 + 50);
};

/** Follows a file on the host, with tail when the host runs commands. */
export async function followOnHost(
  session: SSHSession,
  task: TaskHandle,
  file: string,
  fallback: () => Promise<FollowSource>,
): Promise<void> {
  if (isWindowsSftpPath(file)) {
    return followBySize(task, await fallback());
  }
  let status = "";
  const output = followOutput(
    (value) => (status = value),
    (text) => emitText(task, text),
  );
  session.activeOperations++;
  try {
    await runStreamScript(session, stoppableScript(followWork(file)), {
      signal: task.signal,
      onData: (chunk) => {
        output(chunk);
        return status !== "" && status !== "ok";
      },
    });
    if (task.signal.aborted) return;
    if (status.startsWith("SUDO")) task.finish({ error: "sudo" });
    else if (status === "missing" || status === "denied") {
      task.finish({ error: status });
    } else task.finish({ error: status === "ok" ? "ended" : "failed" });
  } catch (error) {
    if (!(error instanceof NoShellError)) throw error;
    await followBySize(task, await fallback());
  } finally {
    session.activeOperations--;
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

/**
 * Follows by looking at the size every so often. A smaller file, or one that
 * now begins differently, was replaced and is read from the start.
 */
export async function followBySize(
  task: TaskHandle,
  source: FollowSource,
  intervalMs = 2000,
): Promise<void> {
  const readHead = async (size: number) =>
    (await source.head?.(Math.min(size, HEAD_BYTES))) ?? Buffer.alloc(0);
  let decoder = new StringDecoder("utf8");
  let offset: number | null = null;
  let head: Buffer = Buffer.alloc(0);
  let failures = 0;
  while (!task.signal.aborted) {
    try {
      const size = await source.size();
      if (offset === null) {
        const start = Math.max(0, size - FIRST_BYTES);
        head = await readHead(size);
        const first = await source.read(start, size);
        offset = start + first.length;
        // Starting mid file, so drop the part of a line in front.
        const from = start > 0 ? first.indexOf(10) + 1 : 0;
        emitText(task, decoder.write(first.subarray(from)));
      } else if (size !== offset) {
        const now = await readHead(size);
        const same = Math.min(head.length, now.length);
        const replaced =
          size < offset ||
          !now.subarray(0, same).equals(head.subarray(0, same));
        head = now;
        if (replaced) {
          task.emit({ kind: "reset" });
          decoder = new StringDecoder("utf8");
          offset = 0;
        }
        if (size - offset > MAX_STEP) {
          task.emit({ kind: "skipped" });
          offset = size - MAX_STEP;
        }
        const next = await source.read(offset, size);
        offset += next.length;
        emitText(task, decoder.write(next));
      }
      failures = 0;
    } catch {
      // A rotated file can be gone for a moment.
      if (++failures >= MAX_FAILURES || offset === null) {
        return task.finish({ error: "missing" });
      }
    }
    await sleep(intervalMs, task.signal);
  }
}
