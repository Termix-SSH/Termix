import { type AnyFn, SandboxError, plainObject } from "../bridge-values.js";
import { readPath } from "../bridge-paths.js";
import { BridgeCore } from "../bridge-core.js";

export function installOperationCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;

  endpoint.handle("ctx.schedule.keepAwake", ([reason, awake]) => {
    bridge.keepAwake(String(reason ?? "").slice(0, 100), awake === true);
    return undefined;
  });

  // Only from inside one of the plugin's own requests: the person on that
  // request decides, never the plugin.
  endpoint.handle("ctx.operations.approvals.decide", async ([input], token) => {
    const live = token ? bridge.liveRequests.get(token) : undefined;
    if (!live) {
      throw new SandboxError(
        "approvals.decide works only inside one of the plugin's own requests",
        "SANDBOX_UNSUPPORTED",
        400,
      );
    }
    return bridge.callCtx(
      "operations.approvals.decide",
      plainObject(input),
      live.req,
    );
  });

  // Same for cancel and undo: the person on that request acts.
  for (const call of ["cancel", "undo"]) {
    endpoint.handle(`ctx.operations.runs.${call}`, async ([input], token) => {
      const live = token ? bridge.liveRequests.get(token) : undefined;
      if (!live) {
        throw new SandboxError(
          `runs.${call} works only inside one of the plugin's own requests`,
          "SANDBOX_UNSUPPORTED",
          400,
        );
      }
      return bridge.callCtx(
        `operations.runs.${call}`,
        plainObject(input),
        live.req,
      );
    });
  }

  // Child processes run in core. The exit Promise can't cross, so the
  // child asks for it through waitExit and builds its own.
  endpoint.handle("ctx.process.run", async (args) => {
    const run = readPath(bridge.ctx, "process.run");
    if (typeof run !== "function") {
      throw new SandboxError(
        "ctx.process.run is not available",
        "SANDBOX_UNSUPPORTED",
        501,
      );
    }
    const [file, list, options] = args;
    const opts = plainObject(options);
    const handle = (await (run as AnyFn).call(
      readPath(bridge.ctx, "process") as object,
      String(file),
      Array.isArray(list) ? list.map(String) : [],
      {
        ...(typeof opts.cwd === "string" ? { cwd: opts.cwd } : {}),
        ...(opts.env && typeof opts.env === "object"
          ? { env: plainObject(opts.env) }
          : {}),
        ...(typeof opts.timeoutMs === "number"
          ? { timeoutMs: opts.timeoutMs }
          : {}),
      },
    )) as {
      pid?: number;
      onStdout: AnyFn;
      onStderr: AnyFn;
      exited: Promise<unknown>;
      kill: AnyFn;
    };
    return {
      pid: handle.pid,
      onStdout: (listener: unknown) =>
        typeof listener === "function" ? handle.onStdout(listener) : undefined,
      onStderr: (listener: unknown) =>
        typeof listener === "function" ? handle.onStderr(listener) : undefined,
      kill: (signal?: unknown) =>
        handle.kill(signal === "SIGKILL" ? "SIGKILL" : "SIGTERM"),
      waitExit: () => handle.exited,
    };
  });
}
