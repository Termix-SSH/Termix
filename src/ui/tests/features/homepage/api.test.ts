import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createHomepageItem,
  deleteHomepageItem,
  getHomepageItems,
  getHomepageLayout,
  openEmbeddedPage,
  saveHomepageLayout,
  setHomepageApi,
  updateHomepageItem,
} from "@/features/homepage/api";

afterEach(() => setHomepageApi(null));

describe("homepage api", () => {
  it("fails before activate gave it a client", async () => {
    await expect(getHomepageItems()).rejects.toThrow("not ready");
  });

  it("calls the feature's own routes", async () => {
    const reply = async () => ({ data: { grant: "g" } });
    const client = {
      get: vi.fn(reply),
      post: vi.fn(reply),
      put: vi.fn(reply),
      delete: vi.fn(reply),
    };
    setHomepageApi(client as never);
    await getHomepageItems();
    await getHomepageLayout();
    expect(client.get.mock.calls).toEqual([["/items"], ["/layout"]]);
    await createHomepageItem({ typeId: "notes" });
    expect(await openEmbeddedPage(4)).toBe("g");
    expect(client.post.mock.calls).toEqual([
      ["/items", { typeId: "notes" }],
      ["/items/4/view"],
    ]);
    await updateHomepageItem(4, { title: "T" });
    await saveHomepageLayout({ version: 2, entries: [] });
    expect(client.put.mock.calls).toEqual([
      ["/items/4", { title: "T" }],
      ["/layout", { version: 2, entries: [] }],
    ]);
    await deleteHomepageItem(4);
    expect(client.delete).toHaveBeenCalledWith("/items/4");
  });
});
