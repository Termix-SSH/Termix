import { describe, expect, it } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTokenStore } from "../../../features/secret-sources/token-store.js";
import { manifest } from "./helpers.js";

function mockCtx(actor?: string) {
  return createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    actor,
  });
}

describe("token store", () => {
  it("stores and reads back a token for the acting user", async () => {
    const { ctx } = mockCtx("owner-1");
    const store = createTokenStore(ctx);

    await store.set("src-1", "s3cret");
    await expect(store.getForOwner("src-1", "owner-1")).resolves.toBe("s3cret");
  });

  it("reads the owner's token for a caller currently acting as someone else", async () => {
    const { ctx, setActor } = mockCtx("owner-1");
    const store = createTokenStore(ctx);
    await store.set("src-1", "s3cret");

    // A shared source's test/resolve runs as the recipient viewing it.
    setActor("recipient-1");
    await expect(store.getForOwner("src-1", "owner-1")).resolves.toBe("s3cret");
    // ctx.asUser restores the previous actor once it returns.
    expect(ctx.currentActor()).toBe("recipient-1");
  });

  it("clears a token", async () => {
    const { ctx } = mockCtx("owner-1");
    const store = createTokenStore(ctx);
    await store.set("src-1", "s3cret");
    await store.clear("src-1");
    await expect(store.getForOwner("src-1", "owner-1")).resolves.toBeNull();
  });
});
