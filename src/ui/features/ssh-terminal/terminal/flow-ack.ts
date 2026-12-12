/** Acks are sent once this many characters were drawn, or after ACK_DELAY_MS. */
export const ACK_BATCH_CHARS = 64 * 1024;
const ACK_DELAY_MS = 100;

export interface FlowAcker {
  /** The terminal finished drawing this many characters of output. */
  drawn(chars: number): void;
  dispose(): void;
}

/**
 * Batches "ack" messages so the server can pause the shell while the
 * terminal is behind, instead of the browser holding a whole big cat.
 */
export function createFlowAcker(send: (chars: number) => void): FlowAcker {
  let pending = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending <= 0) return;
    const chars = pending;
    pending = 0;
    send(chars);
  };
  return {
    drawn(chars) {
      if (!(chars > 0)) return;
      pending += chars;
      if (pending >= ACK_BATCH_CHARS) flush();
      else if (!timer) timer = setTimeout(flush, ACK_DELAY_MS);
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = 0;
    },
  };
}
