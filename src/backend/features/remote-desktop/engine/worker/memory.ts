import type { Wasm } from "./wasm.js";

/** The most the module's own memory can grow to, set when it is built. */
export const ENGINE_MEMORY_BYTES = 512 * 1024 * 1024;

/**
 * The most one session's worker may hold in total. The heap limit of a
 * worker counts neither buffers nor the module's memory.
 */
export const SESSION_MEMORY_BYTES = 768 * 1024 * 1024;

export const MEMORY_MESSAGE =
  "This session was closed because it used too much memory. Use a smaller screen size and connect again.";

const CHECK_MS = 1000;

/** What this thread holds: its heap, its buffers and the module's memory. */
export function sessionMemory(wasm: Pick<Wasm, "memory">): number {
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers + wasm.memory.buffer.byteLength;
}

export function watchMemory(
  wasm: Pick<Wasm, "memory">,
  limit: number,
  onOver: (bytes: number) => void,
): NodeJS.Timeout {
  const timer = setInterval(() => {
    const bytes = sessionMemory(wasm);
    if (bytes <= limit) return;
    clearInterval(timer);
    onOver(bytes);
  }, CHECK_MS);
  timer.unref();
  return timer;
}
