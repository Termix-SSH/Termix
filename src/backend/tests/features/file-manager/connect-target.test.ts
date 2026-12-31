import { describe, expect, it, vi } from "vitest";
import { resolveConnectTarget } from "../../../features/file-manager/connect-target.js";
import { ConnectInputError } from "../../../features/file-manager/host-identity.js";
import type { FeatureContext } from "../../../features/types.js";

const body = {
  sessionId: "s",
  hostId: 7,
  ip: "10.0.0.7",
  port: 22,
  username: "web",
};

const resolve = (saved: Record<string, unknown> | null) =>
  resolveConnectTarget(
    { ssh: { resolveHost: async () => saved } } as unknown as FeatureContext,
    body,
    "user-1",
    vi.fn(),
    { warn: vi.fn(), error: vi.fn(), info: vi.fn() } as never,
  ).catch((error: unknown) => error);

describe("a saved host the files can't open", () => {
  it.each([
    [
      "a share without a login",
      { id: 7, ip: "10.0.0.7", loginRequired: true },
      /no login for this shared host/,
    ],
    ["another machine under that id", { id: 7, ip: "10.0.0.8" }, /./],
  ])("tells the person why for %s", async (_name, saved, message) => {
    const error = await resolve(saved);
    // The route answers these with their own text, anything else with a 500.
    expect(error).toBeInstanceOf(ConnectInputError);
    expect((error as Error).message).toMatch(message);
  });
});
