import { AsyncResource } from "node:async_hooks";

/**
 * Work that outlives the request that started it (a host to host copy can
 * take hours). In a plugin process every ctx call inside a request's async
 * chain carries that request's token, and core drops the token 30 seconds
 * after the reply, so later SFTP reads and writes were refused with "This
 * plugin call has no valid actor". Work started through runDetached runs in
 * the context activate ran in, which has no request; calls that need a user
 * go through ctx.asUser.
 */
let runner: (<T>(fn: () => T) => T) | null = null;

/** Call from activate, where no request is running. */
export function bindDetached(): void {
  runner = AsyncResource.bind(<T>(fn: () => T): T => fn());
}

export function runDetached<T>(fn: () => T): T {
  return runner ? runner(fn) : fn();
}

export function resetDetachedForTests(): void {
  runner = null;
}
