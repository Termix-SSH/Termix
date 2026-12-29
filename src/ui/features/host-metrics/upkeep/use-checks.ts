import { useCallback, useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/error-message";
import type { UpkeepCheck } from "../../../../types/host-metrics/upkeep.js";
import type { UpkeepApi } from "./upkeep-api";

/** Hosts looked up at the same time. */
const AT_ONCE = 4;

export interface Checks {
  /** What is known so far, by host id. A missing one is still looked up. */
  found: ReadonlyMap<number, UpkeepCheck>;
  /** Looks these hosts up again, with a sudo password when one was typed. */
  again: (hostIds: number[], sudoPassword?: string) => void;
}

function failed(hostId: number, error: string): UpkeepCheck {
  return {
    hostId,
    problem: "failed",
    error,
    warning: null,
    manager: null,
    packages: [],
    security: null,
    held: 0,
    kernel: false,
    self: false,
  };
}

/** Looks up hosts a few at a time, and stops when the view goes away. */
export function useChecks(
  api: UpkeepApi,
  hostIds: number[],
  updates: boolean,
): Checks {
  const [found, setFound] = useState<ReadonlyMap<number, UpkeepCheck>>(
    new Map(),
  );
  const alive = useRef(true);

  const again = useCallback(
    (ids: number[], sudoPassword?: string) => {
      const todo = [...ids];
      setFound((before) => {
        const next = new Map(before);
        for (const id of ids) next.delete(id);
        return next;
      });
      const one = async (id: number): Promise<UpkeepCheck> => {
        try {
          for (;;) {
            const check = await api.check(id, { updates, sudoPassword });
            if (!check.pending || !alive.current) return check;
          }
        } catch (error) {
          return failed(id, apiErrorMessage(error, ""));
        }
      };
      const worker = async () => {
        for (;;) {
          const id = todo.shift();
          if (id === undefined || !alive.current) return;
          const check = await one(id);
          if (alive.current)
            setFound((before) => new Map(before).set(id, check));
        }
      };
      for (let i = 0; i < Math.min(AT_ONCE, ids.length); i++) void worker();
    },
    [api, updates],
  );

  // The hosts are fixed for as long as the view is open.
  const first = useRef(hostIds);
  useEffect(() => {
    alive.current = true;
    again(first.current);
    return () => {
      alive.current = false;
    };
  }, [again]);

  return { found, again };
}
