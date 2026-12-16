import type { PluginJobs } from "@termix-ssh/plugin-sdk/backend";
import { jobs } from "../jobs/jobs.js";
import type { JobHandle } from "../jobs/types.js";
import { getActor } from "./actor.js";
import type { DisposableBag } from "./disposables.js";

export function createPluginJobs(
  pluginId: string,
  bag: DisposableBag,
): PluginJobs {
  const active = new Map<string, { ownerId: string; handle: JobHandle }>();
  const starts: number[] = [];
  let closed = false;
  bag.add(() => {
    closed = true;
    for (const { handle } of active.values()) handle.fail();
    active.clear();
  }, "jobs");

  function find(id: string) {
    const entry = active.get(id);
    if (!entry || entry.ownerId !== getActor())
      throw new Error("Unknown plugin job");
    return entry.handle;
  }

  return {
    async start(title, onStop) {
      const ownerId = getActor();
      if (!ownerId || closed) throw new Error("Job needs an active user");
      if (typeof title !== "string" || !title.trim() || title.length > 160)
        throw new Error("Invalid job title");
      if (onStop !== undefined && typeof onStop !== "function")
        throw new Error("Invalid stop handler");
      const now = Date.now();
      while (starts.length && starts[0] <= now - 60_000) starts.shift();
      if (active.size >= 16 || starts.length >= 60)
        throw new Error("Plugin job limit reached");
      starts.push(now);
      let stopping = false;
      const handle: JobHandle = jobs.start({
        ownerId,
        kind: "plugin",
        featureId: pluginId,
        title: { key: "jobs.title.action", params: { name: title.trim() } },
        stop:
          onStop &&
          (async () => {
            if (stopping || !active.has(handle.id)) return;
            stopping = true;
            try {
              await onStop();
              if (active.delete(handle.id)) handle.stopped();
            } finally {
              stopping = false;
            }
          }),
      });
      active.set(handle.id, { ownerId, handle });
      return handle.id;
    },
    async update(id, percent) {
      if (percent !== null && !Number.isFinite(percent))
        throw new Error("Invalid progress");
      find(id).update({ percent });
    },
    async finish(id) {
      find(id).done();
      active.delete(id);
    },
    async fail(id) {
      find(id).fail();
      active.delete(id);
    },
  };
}
