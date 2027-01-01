import { execCommand } from "../../../hosts/commands.js";
import { liveCmd, parseLive, type LivePrev } from "./live-swap.js";
import type { LiveSample } from "../../../../types/host-metrics/metrics.js";
import type { RequestHandler, Router } from "express";
import { createSamplers, LiveUnsupportedError } from "./live-stream.js";
import { guardedHandler, managerHandler } from "./route-helpers.js";
import type { ManagerRoutesDeps } from "./types.js";
const STALE_MS = 60_000;

export function registerLiveRoutes(app: Router, deps: ManagerRoutesDeps): void {
  const { validateHostId, liveConfig } = deps;
  const streamed = createSamplers(deps.runOnHost);
  deps.onDispose?.(() => streamed.dispose?.());
  // One baseline and one in-flight/recent sample per host, shared by every user
  // and tab, so the host sees at most one exec per admin minimum interval.
  // shortcut: samples are host-level data and the access check runs first;
  // add a per-user key if per-user visibility is ever introduced.
  const prevs = new Map<number, LivePrev>();
  const recent = new Map<
    number,
    { at: number; minMs: number; pending: boolean; sample: Promise<LiveSample> }
  >();

  /** Stops disabled hosts before an SSH connection is borrowed. */
  const gate: RequestHandler = async (req, res, next) => {
    try {
      const config = await liveConfig(parseInt(String(req.params.id), 10));
      if (!config.enabled && req.query?.nowait !== undefined) {
        // The web app asks again now and then, so this is no error there.
        res.json({ unsupported: true, minIntervalS: config.minSeconds });
        return;
      }
      if (!config.enabled) {
        res
          .status(403)
          .json({ error: "Live updates are disabled", code: "LIVE_DISABLED" });
        return;
      }
      res.locals.liveMinMs = config.minSeconds * 1000;
      next();
    } catch (error) {
      next(error);
    }
  };

  // Streaming: a held shell per host samples at the viewer pace, so a poll only
  // reads the cache. It must not hold a pooled connection while it waits, or
  // waiting polls fill the host's pool and the stream can never start.
  const streamHandler = guardedHandler(
    deps.log,
    "live_sample",
    async (hostId, req) => {
      await deps.assertAccess(hostId, "connect");
      const minMs: number = req.res?.locals.liveMinMs;
      // The admin minimum wins over the 5s cap, so a slower floor is never undercut.
      const ms = Math.min(
        Math.max(5000, minMs),
        Math.max(minMs, Number(req.query.ms) || minMs),
      );
      const minIntervalS = minMs / 1000;
      // A held request takes one of the browser's few connections per server,
      // so a page with many hosts would starve every other request.
      try {
        if (req.query.nowait !== undefined) {
          const ready = await streamed(hostId, ms, false);
          return ready
            ? { ...ready, minIntervalS }
            : { pending: true, minIntervalS };
        }
        return { ...(await streamed(hostId, ms)), minIntervalS };
      } catch (error) {
        // Not an error the viewer can fix, so it is a plain answer that tells it to slow down.
        if (error instanceof LiveUnsupportedError)
          return { unsupported: true, minIntervalS };
        throw error;
      }
    },
  );

  const sampleHandler = managerHandler(
    deps,
    "connect",
    "live_sample",
    async (client, host, req) => {
      const minMs: number = req.res?.locals.liveMinMs;
      const now = Date.now();
      // Entries live past their own minimum, so a long minimum is never cut short.
      for (const [k, v] of recent)
        if (!v.pending && now - v.at > Math.max(STALE_MS, v.minMs * 2)) {
          recent.delete(k);
          prevs.delete(k);
        }
      const hit = recent.get(host.id);
      // A running sample is always joined. Failures are reused too, which
      // backs a failing host off to the same pace.
      // The current policy is applied on the way out so a raised minimum reaches clients at once.
      const withPolicy = (p: Promise<LiveSample>) =>
        p.then((s) => ({ ...s, minIntervalS: minMs / 1000 }));
      if (hit && (hit.pending || now - hit.at < minMs)) {
        return withPolicy(hit.sample);
      }

      const before = prevs.get(host.id);
      const sample = (async () => {
        const { stdout, code } = await execCommand(
          client,
          liveCmd(before?.pageBytes),
          5000,
        );
        // A failed run must not replace the baseline with garbage.
        if (code !== 0) throw new Error("live sample failed");
        const parsed = parseLive(stdout, before, now);
        prevs.set(host.id, parsed.next);
        return parsed.sample;
      })();
      const entry = { at: now, minMs, pending: true, sample };
      recent.set(host.id, entry);
      const settle = () => {
        entry.pending = false;
      };
      sample.then(settle, settle);
      return withPolicy(sample);
    },
  );

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/live/{id}:
   *   get:
   *     summary: Lightweight live CPU, memory, network, process and GPU sample (Linux)
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200: { description: One live sample, shared per host and reused until the admin minimum interval passes. With ?stream it is read from a held stream per host, which on hosts with an NVIDIA or AMD GPU also carries gpu and gpuAt, and with ?nowait it answers pending true instead of waiting for the stream's first frames. Includes minIntervalS. }
   *       403: { description: No access, or live updates are disabled (code LIVE_DISABLED). }
   *       422: { description: "The host refused, for example because its key is not trusted yet." }
   */
  app.get(
    "/host-metrics/managers/live/:id",
    validateHostId,
    gate,
    (req, res) =>
      req.query?.stream !== undefined
        ? streamHandler(req, res)
        : sampleHandler(req, res),
  );
}
