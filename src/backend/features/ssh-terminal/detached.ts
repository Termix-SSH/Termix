import { AsyncResource } from "node:async_hooks";

/**
 * Work that outlives the socket that started it. In a plugin process every
 * ctx call carries the token of the request or socket it runs under, and
 * core drops a socket's token when the socket closes. A session keeps
 * running detached for a while after that, so its recording writes would be
 * refused with "This plugin call has no valid actor". Work started through
 * runDetached runs in the context activate ran in, which has no request.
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
