import { describe, expect, it, vi } from "vitest";
import { runSnippetBinding } from "@/features/snippets/run-snippet-binding";

describe("a key bound to a note", () => {
  it("types it and does not press Enter", async () => {
    const note = { id: 4, name: "Steps", content: "reboot", isNote: true };
    const send = vi.fn();
    const app = {
      api: { get: vi.fn(async () => ({ data: note })) },
      t: (key: string) => key,
      confirm: vi.fn(async () => true),
    };

    runSnippetBinding(
      app as never,
      { type: "runSnippet", snippetId: "4" } as never,
      { send } as never,
    );

    await vi.waitFor(() => expect(send).toHaveBeenCalledWith("reboot"));
  });
});
