import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/user-management-api", () => ({
  getSessions: async () => ({
    sessions: Array.from({ length: 26 }, (_, index) => ({
      id: String(index),
      userId: "user",
      username: `session-${index + 1}`,
      deviceInfo: "Browser",
      lastActiveAt: "",
      expiresAt: "",
    })),
  }),
  revokeSession: vi.fn(),
  revokeAllUserSessions: vi.fn(),
}));

import { Sessions } from "@/settings/server/Sessions";

it("renders one page of sessions at a time and reaches the last session", async () => {
  render(<Sessions />);
  expect(await screen.findByText("session-1")).toBeTruthy();
  expect(screen.queryByText("session-26")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "common.next" }));
  expect(screen.getByText("session-26")).toBeTruthy();
  expect(screen.queryByText("session-1")).toBeNull();
});
