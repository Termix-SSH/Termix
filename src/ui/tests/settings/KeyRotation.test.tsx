import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  post: vi.fn(),
  confirm: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  authApi: { post: m.post },
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("sonner", () => ({ toast: m.toast }));

import { KeyRotation } from "@/settings/server/KeyRotation";

const press = (at: number) =>
  fireEvent.click(
    screen.getAllByText("settings.security.newKeyButton")[at] as HTMLElement,
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.confirm.mockResolvedValue(true);
});

describe("new server keys", () => {
  it("changes nothing until it is confirmed", async () => {
    m.confirm.mockResolvedValue(false);
    render(<KeyRotation />);
    press(0);
    press(1);
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(2));
    expect(m.post).not.toHaveBeenCalled();
  });

  it("signs out with the page after a new sign-in key", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    m.post.mockResolvedValue({ data: { sessionsEnded: 3 } });
    render(<KeyRotation />);
    press(0);
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(m.post).toHaveBeenCalledWith("/encryption/regenerate-jwt");
    vi.unstubAllGlobals();
  });

  it("says when some values stayed on the old encryption key", async () => {
    m.post.mockResolvedValueOnce({ data: { failedValues: 0 } });
    render(<KeyRotation />);
    press(1);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    expect(m.post).toHaveBeenCalledWith("/encryption/rotate-key");
    m.post.mockResolvedValueOnce({ data: { failedValues: 2 } });
    press(1);
    await waitFor(() => expect(m.toast.warning).toHaveBeenCalled());
  });

  it("points at the environment for a key set there", async () => {
    m.post.mockRejectedValueOnce({
      response: { data: { code: "EXTERNAL_SECRET" } },
    });
    render(<KeyRotation />);
    press(1);
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenLastCalledWith(
        expect.stringContaining("newKeyExternal"),
      ),
    );
    m.post.mockRejectedValueOnce(new Error("x"));
    press(1);
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenLastCalledWith(
        "settings.security.newKeyFailed",
      ),
    );
  });
});
