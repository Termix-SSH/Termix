import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({
  dismiss: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { LoginToasts } from "@/auth/LoginToasts";

it("clears what the pages said before it says the session ended", () => {
  render(<LoginToasts sessionEnded notice={null} error={null} />);
  const cleared = toast.dismiss.mock.calls.findIndex(
    (call) => call.length === 0,
  );
  expect(cleared).toBeGreaterThanOrEqual(0);
  expect(toast.dismiss.mock.invocationCallOrder[cleared]).toBeLessThan(
    toast.info.mock.invocationCallOrder[0],
  );
});
