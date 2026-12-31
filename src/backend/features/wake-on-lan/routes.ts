import type { Request, Response, Router } from "express";
import { inContainer } from "../../hosts/scan/targets.js";
import { jobs } from "../../jobs/jobs.js";
import type { JobHandle } from "../../jobs/types.js";
import { hostStatus } from "../../plugins/host-status-provider.js";
import type { FeatureContext } from "../types.js";
import { WAIT_MS, WakeError, type Waker } from "./waker.js";

const CHECK_MS = 4_000;

/**
 * Sends the packet and watches the host until it answers, as a job in the
 * bottom bar. Waking the same host again while it runs sends another packet.
 */
export function createWakeJobs(
  ctx: FeatureContext,
  waker: Waker,
  {
    checkMs = CHECK_MS,
    waitMs = WAIT_MS,
    container = inContainer as () => boolean,
  } = {},
) {
  const running = new Set<string>();

  async function send(hostId: number, name: string): Promise<void> {
    let success = false;
    try {
      await waker.send(hostId);
      success = true;
    } finally {
      await ctx.audit.record({
        action: "wake_on_lan_send",
        resourceType: "host",
        resourceId: String(hostId),
        resourceName: name,
        success,
      });
    }
  }

  async function watch(
    job: JobHandle,
    hostId: number,
    name: string,
    stopped: () => boolean,
    fromHere: boolean,
  ): Promise<void> {
    try {
      await send(hostId, name);
      job.update({ detail: { key: "features.wake-on-lan.job.waiting" } });
      const until = Date.now() + waitMs;
      while (!stopped() && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, checkMs));
        if (stopped() || !(await waker.isUp(hostId))) continue;
        hostStatus.reportLogin(hostId, { ok: true });
        job.done({ key: "features.wake-on-lan.job.up" });
        return;
      }
      if (!stopped()) {
        // A container's own network often keeps the broadcast in.
        const kept = fromHere && container();
        job.fail({
          key: `features.wake-on-lan.job.${kept ? "notUpContainer" : "notUp"}`,
        });
      }
    } catch (error) {
      if (!(error instanceof WakeError)) {
        ctx.log.warn(`Waking host ${hostId} failed: ${String(error)}`);
      }
      job.fail({
        key:
          error instanceof WakeError
            ? error.key
            : "features.wake-on-lan.errors.failed",
      });
    }
  }

  return {
    async start(hostId: number): Promise<void> {
      const { wakeThrough } = await waker.check(hostId);
      const ownerId = ctx.currentActor()!;
      const host = await ctx.hosts.get(hostId);
      const name = host?.name || host?.ip || String(hostId);
      const key = `${ownerId}:${hostId}`;
      if (running.has(key)) {
        await send(hostId, name);
        return;
      }
      running.add(key);
      let stop = false;
      const job = jobs.start({
        ownerId,
        kind: "wake-on-lan",
        featureId: "wake-on-lan",
        title: { key: "features.wake-on-lan.job.title", params: { name } },
        hostIds: [hostId],
        stop: () => {
          stop = true;
          running.delete(key);
          job.stopped();
        },
      });
      void watch(job, hostId, name, () => stop, !wakeThrough).finally(() => {
        if (!stop) running.delete(key);
      });
    },
  };
}

export function registerRoutes(
  router: Router,
  ctx: FeatureContext,
  wakes: ReturnType<typeof createWakeJobs>,
): void {
  /**
   * @openapi
   * /plugin-api/wake-on-lan/host/{hostId}/wake:
   *   post:
   *     summary: Wake a host
   *     description: Sends a Wake-on-LAN packet to the host's MAC address, from the Termix server or through the SSH host its settings name, and watches it come up as a job. Needs connect access to the host and to the host it goes through, and wake-on-lan.send.
   *     tags:
   *       - Wake-on-LAN
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       202:
   *         description: The job started.
   *       400:
   *         description: Invalid host, or it has no MAC address.
   *       403:
   *         description: No access to the host.
   *       502:
   *         description: The packet could not be sent again.
   */
  router.post(
    "/host/:hostId/wake",
    ctx.rbac.require("send") as never,
    async (req: Request, res: Response) => {
      const hostId = Number(req.params.hostId);
      if (!Number.isSafeInteger(hostId) || hostId <= 0) {
        res.status(400).json({ error: "Invalid host" });
        return;
      }
      try {
        await wakes.start(hostId);
        res.status(202).json({ success: true });
      } catch (error) {
        const known = error instanceof WakeError ? error : null;
        if (!known) {
          ctx.log.warn(`Waking host ${hostId} failed: ${String(error)}`);
        }
        const status =
          known?.code === "noAccess"
            ? 403
            : known?.code === "noMac"
              ? 400
              : 502;
        res.status(status).json({
          error: status < 500 ? known!.message : "Could not wake the host",
          key: known?.key ?? "features.wake-on-lan.errors.failed",
        });
      }
    },
  );
}
