/** Idle background frames kept at once; the least recently used stop first. */
const MAX_IDLE_FRAMES = 4;

/** Background frames that may boot at once; the rest wait their turn. */
export const MAX_STARTING_FRAMES = 3;
/** A frame booted only to learn what its plugin registers stops this soon. */
export const COLD_LINGER_MS = 1_000;

interface SlotTicket {
  urgent: boolean;
  go: () => void;
}

let startingFrames = 0;
const slotQueue: SlotTicket[] = [];

interface RunningFrame {
  lastUse: () => number;
  /** Up, with nothing that needs it running. */
  idle: () => boolean;
  stop: () => void;
}
export const runningFrames = new Map<string, RunningFrame>();

/** Stops the least recently used idle frames past MAX_IDLE_FRAMES. */
export function trimIdleFrames(): void {
  const idle = [...runningFrames.values()]
    .filter((entry) => entry.idle())
    .sort((a, b) => a.lastUse() - b.lastUse());
  for (const entry of idle.slice(
    0,
    Math.max(0, idle.length - MAX_IDLE_FRAMES),
  )) {
    entry.stop();
  }
}

function nextSlot(): void {
  for (;;) {
    // Frames something on screen needs get a lane of their own on top.
    const index = slotQueue.findIndex((ticket) => ticket.urgent);
    const urgent = index >= 0;
    const limit = urgent ? MAX_STARTING_FRAMES * 2 : MAX_STARTING_FRAMES;
    if (slotQueue.length === 0 || startingFrames >= limit) return;
    const [ticket] = slotQueue.splice(urgent ? index : 0, 1);
    startingFrames++;
    ticket.go();
  }
}

/**
 * Waits for a boot slot. Frames something on screen needs go before frames
 * that only report registrations. Call the result once the frame is up.
 */
export function takeFrameSlot(ticket: Omit<SlotTicket, "go">): {
  ready: Promise<() => void>;
  promote: () => void;
} {
  let entry: SlotTicket | null = null;
  const ready = new Promise<() => void>((resolve) => {
    entry = {
      ...ticket,
      go: () => {
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          startingFrames--;
          nextSlot();
        });
      },
    };
    slotQueue.push(entry);
    nextSlot();
  });
  return {
    ready,
    promote: () => {
      if (entry) entry.urgent = true;
    },
  };
}

/** Test seam. */
export function resetFrameSlots(): void {
  startingFrames = 0;
  slotQueue.length = 0;
  runningFrames.clear();
}
