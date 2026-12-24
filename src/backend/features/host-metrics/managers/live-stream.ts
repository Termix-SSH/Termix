import { liveCmd, parseLive, type LivePrev } from "./live-swap.js";
import type { LiveSample } from "../../../../types/host-metrics/metrics.js";
import type { GpuMetrics } from "../../../../types/host-metrics/stats-widgets.js";
import {
  LIVE_GPU_COMMAND,
  LIVE_GPU_MARK,
  LIVE_GPU_PROBE,
  parseLiveGpuOutput,
} from "../widgets/gpu-collector.js";
import type { RunOnHost } from "./types.js";
import { shellQuote } from "../../../../types/shell-quote.js";

// The SDK's awk program, so the stream always matches its parser. It holds no single quote.
const AWK = liveCmd(1).split("'")[1];

/**
 * One long-lived shell per viewed host prints a sample every `ms` and the
 * server keeps only the latest. Viewers read that cache, so the host runs one
 * awk (no process scan on most ticks) however many people watch. Hosts with
 * a GPU also print its readings every `gpuEvery` ticks.
 * shortcut: fractional sleep needs GNU or busybox sleep, and the loop may run one
 * extra tick after the channel closes; add a heartbeat if that ever matters.
 */
export const liveStreamCmd = (
  ms: number,
  procEvery: number,
  gpuEvery = procEvery,
) =>
  "sh -c " +
  shellQuote(
    "pg=$(getconf PAGESIZE); n=0; " +
      LIVE_GPU_PROBE +
      " while :; do if [ $((n % " +
      procEvery +
      ")) -eq 0 ]; then awk -v pg=$pg '" +
      AWK +
      "' /proc/[0-9]*/stat; else awk -v pg=$pg '" +
      AWK +
      "'; fi; if [ $g = 1 ] && [ $((n % " +
      gpuEvery +
      ")) -eq 0 ]; then " +
      LIVE_GPU_COMMAND +
      " fi; echo '##END'; n=$((n+1)); sleep " +
      ms / 1000 +
      " 2>/dev/null || sleep 1; done",
  );

const IDLE_MS = 10_000;
const FAIL_RETRY_MS = 5000;
// A host without /proc (macOS, BSD) or sh (Windows) is not asked again for this long.
const UNSUPPORTED_MS = 10 * 60_000;
const MAX_BUF = 1_000_000;
const waitMs = (ms: number) => Math.max(5000, 2 * ms + 3000);

interface Slot {
  ms: number;
  started: number;
  want: Map<number, number>;
  prev?: LivePrev;
  /** Parser state at the last process scan, so process CPU spans scan to scan. */
  scan?: LivePrev;
  procs?: Pick<LiveSample, "count" | "running" | "procs">;
  /** The last GPU reading, kept between the ticks that print none. */
  gpu?: GpuMetrics;
  gpuAt?: number;
  sample?: LiveSample;
  at: number;
  count: number;
  seen: number;
  stopped: boolean;
  error?: Error;
  failedAt: number;
  waiters: { ok: () => void; bad: (e: Error) => void }[];
  close?: () => void;
}

/** Thrown for a host that cannot stream live samples, so no new stream is started. */
export class LiveUnsupportedError extends Error {
  constructor() {
    super("live updates are not supported on this host");
    this.name = "LiveUnsupportedError";
  }
}

const isUnsupported = (e: Error) =>
  e instanceof LiveUnsupportedError || /\/proc data missing/.test(e.message);

/** Returns the freshest sample for a host, starting its stream on first use. */
export function createSamplers(runOnHost: RunOnHost) {
  const slots = new Map<number, Slot>();
  const unsupported = new Map<number, number>();

  const drop = (hostId: number, slot: Slot) => {
    slot.stopped = true;
    slot.close?.();
    if (slots.get(hostId) === slot) slots.delete(hostId);
  };
  const fail = (slot: Slot, error: Error, hostId: number) => {
    if (slot.error) return;
    slot.error = error;
    slot.failedAt = Date.now();
    if (isUnsupported(error))
      unsupported.set(hostId, slot.failedAt + UNSUPPORTED_MS);
    slot.stopped = true;
    for (const w of slot.waiters.splice(0)) w.bad(error);
    slot.close?.();
  };

  const start = (
    hostId: number,
    ms: number,
    want: Map<number, number>,
  ): Slot => {
    const slot: Slot = {
      ms,
      started: Date.now(),
      want,
      at: 0,
      count: 0,
      seen: Date.now(),
      stopped: false,
      failedAt: 0,
      waiters: [],
    };
    slots.set(hostId, slot);
    const procEvery = Math.max(1, Math.round(2000 / ms));
    // With the process scan: nvidia-smi is much heavier than the awk sample.
    const gpuEvery = procEvery;
    const cmd = liveStreamCmd(ms, procEvery, gpuEvery);
    runOnHost(
      hostId,
      "connect",
      (client) =>
        new Promise<void>((resolve) => {
          client.exec(cmd, (err, stream) => {
            if (err || !stream) {
              fail(slot, err ?? new Error("live stream failed"), hostId);
              return resolve();
            }
            slot.close = () => stream.close();
            if (slot.stopped) stream.close();
            stream.stderr?.on("data", () => {});
            let buf = "";
            stream.on("data", (d: Buffer) => {
              buf += d.toString();
              if (buf.length > MAX_BUF) buf = "";
              let i: number;
              while ((i = buf.indexOf("##END\n")) >= 0) {
                const frame = buf.slice(0, i);
                buf = buf.slice(i + 6);
                const gpuMarkIdx = frame.indexOf(LIVE_GPU_MARK + "\n");
                const chunk =
                  gpuMarkIdx === -1 ? frame : frame.slice(0, gpuMarkIdx);
                if (gpuMarkIdx !== -1) {
                  slot.gpu = parseLiveGpuOutput(
                    frame.slice(gpuMarkIdx + LIVE_GPU_MARK.length + 1),
                  );
                  slot.gpuAt = Date.now();
                }
                try {
                  const p = parseLive(chunk, slot.prev);
                  slot.prev = p.next;
                  // Fast ticks print no process section; keep the last scan's processes.
                  if (chunk.split("@@\n")[5]?.trim()) {
                    const s = parseLive(chunk, slot.scan);
                    slot.scan = s.next;
                    slot.procs = {
                      count: s.sample.count,
                      running: s.sample.running,
                      procs: s.sample.procs,
                    };
                  }
                  slot.sample = {
                    ...p.sample,
                    ...slot.procs,
                    ...(slot.gpu && slot.gpu.gpus.length > 0
                      ? { gpu: slot.gpu, gpuAt: slot.gpuAt }
                      : {}),
                  };
                  slot.at = Date.now();
                  if (++slot.count >= 2)
                    for (const w of slot.waiters.splice(0)) w.ok();
                } catch (e) {
                  fail(slot, e as Error, hostId);
                }
              }
            });
            stream.on("close", (code?: number | null) => {
              // The loop never ends by itself, so a failed exit before the
              // first frame means the host cannot run it.
              if (!slot.stopped)
                fail(
                  slot,
                  code && !slot.prev
                    ? new LiveUnsupportedError()
                    : new Error("live stream closed"),
                  hostId,
                );
              resolve();
            });
          });
        }),
    ).catch((e) => {
      fail(slot, e as Error, hostId);
    });
    return slot;
  };

  let timer: NodeJS.Timeout | undefined;
  function sweep() {
    const now = Date.now();
    for (const [id, s] of slots) if (now - s.seen > IDLE_MS) drop(id, s);
    if (slots.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  /** With wait false, answers null until the first frames are in instead of holding the request. */
  async function sample(hostId: number, ms: number): Promise<LiveSample>;
  async function sample(
    hostId: number,
    ms: number,
    wait: false,
  ): Promise<LiveSample | null>;
  async function sample(
    hostId: number,
    ms: number,
    wait = true,
  ): Promise<LiveSample | null> {
    const now = Date.now();
    const until = unsupported.get(hostId);
    if (until !== undefined) {
      if (now < until) throw new LiveUnsupportedError();
      unsupported.delete(hostId);
    }
    let slot = slots.get(hostId);
    if (slot?.error && now - slot.failedAt < FAIL_RETRY_MS) throw slot.error;
    const want = slot?.want ?? new Map<number, number>();
    want.set(ms, now);
    for (const [k, t] of want) if (now - t > IDLE_MS) want.delete(k);
    const target = Math.min(...want.keys());
    // Faster demand, expired fast demand, failure, no first frames or a stall restarts the stream.
    if (
      slot &&
      (target < slot.ms ||
        target >= 2 * slot.ms ||
        slot.error ||
        (slot.count < 2 && now - slot.started > waitMs(slot.ms)) ||
        (slot.at > 0 && now - slot.at > Math.max(10_000, 4 * slot.ms)))
    ) {
      const pending = slot.waiters.splice(0);
      drop(hostId, slot);
      slot = start(hostId, target, want);
      slot.waiters.push(...pending);
    }
    slot ??= start(hostId, target, want);
    timer ??= setInterval(sweep, 2000).unref();
    slot.seen = now;
    if (slot.count < 2) {
      if (!wait) return null;
      const s = slot;
      await new Promise<void>((ok, bad) => {
        const w = {
          ok: () => (clearTimeout(t), ok()),
          bad: (e: Error) => (clearTimeout(t), bad(e)),
        };
        const t = setTimeout(() => {
          s.waiters = s.waiters.filter((x) => x !== w);
          bad(new Error("live stream timed out"));
        }, waitMs(s.ms));
        s.waiters.push(w);
      });
    }
    return slot.sample ?? s_fallback(slot);
  }
  const s_fallback = (slot: Slot): LiveSample => {
    throw slot.error ?? new Error("live stream stopped");
  };
  return Object.assign(sample, {
    dispose() {
      clearInterval(timer);
      for (const [id, s] of [...slots]) {
        for (const w of s.waiters.splice(0))
          w.bad(new Error("live stream stopped"));
        drop(id, s);
      }
    },
  });
}
