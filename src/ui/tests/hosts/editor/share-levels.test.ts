import { describe, expect, it } from "vitest";
import authz from "../../../../../authz.json";
import {
  HOST_ACTIONS,
  SHARE_LEVELS,
  type ShareLevel,
} from "../../../../../e2e/api/share-levels";
import { canMute } from "@/features/alerts/maintenance-targets";
import { canMaintain } from "@/features/host-metrics/upkeep/upkeep-hosts";
import {
  canDeleteHost,
  canEditHost,
  canMoveHost,
  canShareHost,
  shareAllows,
} from "@/hosts/editor/host-permissions";
import type { Host } from "@/types/ui-types";

const RANK = [...SHARE_LEVELS, "owner"];

const seenBy = (level: ShareLevel | "owner") =>
  ({
    id: "1",
    enableSsh: true,
    isShared: level !== "owner",
    permissionLevel: level === "owner" ? undefined : level,
  }) as Host;

/** Every action is called for real in e2e/api/tests/share-levels.api.ts. */
describe("what the screens offer at each share level", () => {
  it.each(HOST_ACTIONS.filter((action) => action.shown))(
    "$from and up are offered to $does",
    ({ from, shown }) => {
      const offers: Record<string, (host: Host) => boolean> = {
        canDeleteHost,
        canEditHost,
        canMaintain,
        canMoveHost,
        canMute,
        canShareHost,
        shareAllows: (host) => from !== "owner" && shareAllows(host, from),
      };
      for (const level of [...SHARE_LEVELS, "owner"] as const)
        expect(offers[shown!](seenBy(level)), level).toBe(
          RANK.indexOf(level) >= RANK.indexOf(from),
        );
    },
  );

  it.each(HOST_ACTIONS.filter((action) => action.authz))(
    "authz.json says who may $does",
    ({ authz: key, from }) => {
      const routes = authz.routes as Record<
        string,
        {
          resource?: { min?: string };
          expect?: Record<string, string>;
        }
      >;
      const entry = routes[key!];
      const listed =
        entry.expect?.["share-manage"] === "refuse"
          ? "owner"
          : (entry.resource?.min ?? "connect");
      expect(listed).toBe(from);
    },
  );
});
