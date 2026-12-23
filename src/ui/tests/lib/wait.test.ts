import { afterEach, expect, it, vi } from "vitest";
import { anyErrorMessage, apiErrorMessage } from "@/lib/error-message";
import { wait } from "@/lib/wait";

afterEach(() => vi.useRealTimers());

it("ends early when aborted, and at once when already aborted", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const waiting = wait(60_000, controller.signal);
  controller.abort();
  await waiting;
  await wait(60_000, controller.signal);
  expect(vi.getTimerCount()).toBe(0);
});

it("prefers the server's reason over the error's own text", () => {
  const refused = Object.assign(new Error("Request failed with status 400"), {
    response: { data: { error: "Name is taken" } },
  });
  expect(apiErrorMessage(refused, "fallback")).toBe("Name is taken");
  expect(anyErrorMessage(refused)).toBe("Name is taken");
  expect(apiErrorMessage(new Error("offline"), "fallback")).toBe("fallback");
  expect(anyErrorMessage(new Error("offline"))).toBe("offline");
});
