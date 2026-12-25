import type { Request, Response, Router } from "express";
import { SourceError } from "../../hosts/sources/types.js";
import { jobs } from "../../jobs/jobs.js";
import type { FeatureContext } from "../types.js";
import { openScreen } from "./console.js";
import { guestLinkOf, isFrom, machineId } from "./guest-link.js";
import {
  isGuestId,
  listGuests,
  parseCluster,
  POWER_ACTIONS,
  powerCommand,
  pveshGet,
  withPvesh,
  type Guest,
  type PowerAction,
  type PveshRunner,
} from "./pvesh.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** A clean shutdown waits for the guest, which can take minutes. */
const POWER_MS = 5 * 60_000;
/** The cluster's guest list is up to 10 seconds behind the guests. */
const LIST_LAG_MS = 20_000;
const LIST_CHECK_MS = 2_000;

/** A guest in the Guests table, with the host it is in Termix. */
interface GuestRow extends Guest {
  hostId: number | null;
  hostName: string | null;
}

async function readGuests(
  ctx: FeatureContext,
  hostId: number,
): Promise<{ items: GuestRow[]; node: string | null }> {
  const { guests, cluster } = await withPvesh(ctx, hostId, async (run) => ({
    guests: await listGuests(run),
    cluster: await pveshGet(run, "/cluster/status").then(
      parseCluster,
      () => null,
    ),
  }));
  const owned = await ctx.hosts.listOwned();
  const place = {
    hostId,
    syncId: owned.find((host) => host.id === hostId)?.syncId ?? null,
    clusterName: cluster?.name ?? null,
  };
  const linked = new Map<string, { id: number; name: string }>();
  for (const host of owned) {
    const link = guestLinkOf(host.pluginSettings.proxmoxConfig);
    if (!link || !isFrom(link, place) || linked.has(machineId(link))) continue;
    linked.set(machineId(link), { id: host.id, name: host.name || host.ip });
  }
  const items = guests
    .map((guest) => {
      const host = linked.get(machineId(guest));
      return {
        ...guest,
        name: guest.name || String(guest.vmid),
        hostId: host?.id ?? null,
        hostName: host?.name ?? null,
      };
    })
    .sort((a, b) => a.vmid - b.vmid);
  return { items, node: cluster?.nodes.find((n) => n.local)?.name ?? null };
}

/** Waits until the guest list says what the action did, so the table does. */
async function waitForList(
  run: PveshRunner,
  guest: Guest,
  action: PowerAction,
): Promise<void> {
  if (action === "reboot") return;
  const wanted = action === "start" ? "running" : "stopped";
  const until = Date.now() + LIST_LAG_MS;
  while (Date.now() < until) {
    const now = (await listGuests(run)).find((g) => g.vmid === guest.vmid);
    if (!now || now.status === wanted) return;
    await new Promise((resolve) => setTimeout(resolve, LIST_CHECK_MS));
  }
}

async function runPower(
  ctx: FeatureContext,
  hostId: number,
  guest: Guest,
  action: PowerAction,
): Promise<void> {
  const name = guest.name || String(guest.vmid);
  const job = jobs.start({
    ownerId: ctx.currentActor()!,
    kind: "proxmox-power",
    featureId: "proxmox",
    title: { key: `features.proxmox.job.${action}`, params: { name } },
    hostIds: [hostId],
    link: { tabType: "proxmox", hostId, data: { vmid: guest.vmid } },
  });
  let ok = false;
  try {
    const result = await withPvesh(ctx, hostId, async (run) => {
      const answer = await run(powerCommand(guest, action), POWER_MS);
      if (answer.code === 0) {
        await waitForList(run, guest, action).catch(() => {});
      }
      return answer;
    });
    ok = result.code === 0;
    if (!ok) {
      ctx.log.warn(
        `Proxmox refused to ${action} guest ${guest.vmid}: ${result.stderr.trim().slice(0, 500)}`,
      );
    }
  } catch (error) {
    ctx.log.warn(
      `Could not ${action} guest ${guest.vmid}: ${getErrorMessage(error)}`,
    );
  }
  if (ok) job.done();
  else job.fail({ key: "features.proxmox.job.failed" });
  await ctx.audit.record({
    action: `proxmox_guest_${action}`,
    resourceType: "host",
    resourceId: String(hostId),
    resourceName: name,
    details: JSON.stringify({ vmid: guest.vmid }),
    success: ok,
  });
}

export function registerRoutes(router: Router, ctx: FeatureContext): void {
  router.use(ctx.rbac.require("guests") as never);

  const route =
    (
      level: "connect" | "edit",
      handler: (req: Request, res: Response, hostId: number) => Promise<void>,
    ) =>
    async (req: Request, res: Response) => {
      const hostId = Number(req.params.hostId);
      if (!isGuestId(hostId)) {
        res.status(400).json({ error: "Invalid host" });
        return;
      }
      try {
        if (!(await ctx.hosts.checkAccess(hostId, level)).hasAccess) {
          res.status(403).json({ error: "You need more access to this host" });
          return;
        }
        await handler(req, res, hostId);
      } catch (error) {
        if (!(error instanceof SourceError)) {
          ctx.log.warn(`Proxmox request failed: ${getErrorMessage(error)}`);
        }
        res.status(502).json({
          error: "Proxmox did not answer",
          key:
            error instanceof SourceError
              ? error.key
              : "features.proxmox.errors.connect",
        });
      }
    };

  /**
   * @openapi
   * /plugin-api/proxmox/guests/{hostId}/tree:
   *   get:
   *     summary: Guests of a Proxmox host
   *     description: The VMs and containers of the cluster the host belongs to, each with the host it is in Termix. Needs connect access to the host and proxmox.guests.
   *     tags:
   *       - Proxmox
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The guests, and the name of the node the host is.
   *       403:
   *         description: No access to the host.
   *       502:
   *         description: Proxmox could not be read, with the reason as a text key.
   */
  router.get(
    "/guests/:hostId/tree",
    route("connect", async (_req, res, hostId) => {
      res.json(await readGuests(ctx, hostId));
    }),
  );

  /**
   * @openapi
   * /plugin-api/proxmox/guests/{hostId}/{vmid}/power/{action}:
   *   post:
   *     summary: Start, shut down, reboot or stop a guest
   *     description: Runs as a job. Needs edit access to the host and proxmox.guests.
   *     tags:
   *       - Proxmox
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: vmid
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: action
   *         required: true
   *         schema:
   *           type: string
   *           enum: [start, shutdown, reboot, stop]
   *     responses:
   *       202:
   *         description: The job has started.
   *       400:
   *         description: Not a guest id or action.
   *       403:
   *         description: No edit access to the host.
   *       404:
   *         description: No such guest.
   *       502:
   *         description: Proxmox could not be read, with the reason as a text key.
   */
  router.post(
    "/guests/:hostId/:vmid/power/:action",
    route("edit", async (req, res, hostId) => {
      const vmid = Number(req.params.vmid);
      const action = req.params.action as PowerAction;
      if (!isGuestId(vmid) || !POWER_ACTIONS.includes(action)) {
        res.status(400).json({ error: "Invalid guest or action" });
        return;
      }
      // Its node and type come from Proxmox, never from the request.
      const guests = await withPvesh(ctx, hostId, listGuests);
      const guest = guests.find((entry) => entry.vmid === vmid);
      if (!guest) {
        res.status(404).json({ error: "Guest not found" });
        return;
      }
      void runPower(ctx, hostId, guest, action);
      res.status(202).json({ started: true });
    }),
  );

  /**
   * @openapi
   * /plugin-api/proxmox/guests/{hostId}/{vmid}/screen:
   *   post:
   *     summary: Open a VM's screen
   *     description: Returns a one time token for the remote desktop display. Needs edit access to the host and proxmox.guests.
   *     tags:
   *       - Proxmox
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: vmid
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The display token.
   *       400:
   *         description: Not a guest id.
   *       403:
   *         description: No edit access to the host.
   *       502:
   *         description: The screen could not be opened, with the reason as a text key.
   */
  router.post(
    "/guests/:hostId/:vmid/screen",
    route("edit", async (req, res, hostId) => {
      const vmid = Number(req.params.vmid);
      if (!isGuestId(vmid)) {
        res.status(400).json({ error: "Invalid guest" });
        return;
      }
      res.json(await openScreen(ctx, hostId, vmid));
    }),
  );
}
