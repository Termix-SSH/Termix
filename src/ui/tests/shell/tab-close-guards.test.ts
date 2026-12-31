import { expect, it, vi } from "vitest";
import { canCloseTab, registerTabCloseGuard } from "@/shell/tab-close-guards";

it("asks through the visible shell when closing a hidden tab", async () => {
  const confirm = vi.fn(async () => false);
  const localConfirm = vi.fn(async () => true);
  const unregister = registerTabCloseGuard("hidden", (ask = localConfirm) =>
    ask({ title: "Unsaved changes" }),
  );
  try {
    expect(await canCloseTab("hidden", confirm)).toBe(false);
    expect(confirm).toHaveBeenCalledWith({ title: "Unsaved changes" });
    expect(localConfirm).not.toHaveBeenCalled();
  } finally {
    unregister();
  }
});
