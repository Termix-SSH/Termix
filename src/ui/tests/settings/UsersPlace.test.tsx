import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UsersPlace from "@/settings/server/UsersPlace";

const TOTAL = 26;
const everyone = Array.from({ length: TOTAL }, (_, i) => ({
  userId: `u${i}`,
  username: `person-${String(i).padStart(2, "0")}`,
  isAdmin: false,
  isOidc: false,
}));
const api = vi.hoisted(() => ({
  getUserList: vi.fn(),
  deleteUser: vi.fn(async () => ({})),
}));

vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/user-management-api")>()),
  getUserList: api.getUserList,
  deleteUser: api.deleteUser,
}));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/rbac-api")>()),
  getRoles: async () => ({ roles: [] }),
}));
vi.mock("@/hooks/use-permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-permissions")>()),
  usePermissions: () => ({
    loaded: true,
    isAdmin: false,
    has: (right: string) =>
      ["admin.users.view", "admin.users.manage"].includes(right),
  }),
}));
vi.mock("@/settings/context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/settings/context")>()),
  useSettings: () => ({ isAdmin: false }),
}));
vi.mock("@/settings/server/users/AccessReview", () => ({
  AccessReview: () => null,
}));
vi.mock("@/settings/server/users/Invites", () => ({ Invites: () => null }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

let left = everyone;
beforeEach(() => {
  left = everyone;
  api.deleteUser.mockClear();
  api.getUserList.mockImplementation(
    async ({ offset = 0, limit = 100 }: Record<string, number> = {}) => ({
      users: left.slice(offset, offset + limit),
      total: left.length,
    }),
  );
});

describe("the account list", () => {
  it("asks who gets the hosts before it deletes, and stays on its page", async () => {
    render(<UsersPlace />);
    await screen.findByText("person-00");
    await userEvent.click(screen.getByRole("button", { name: "common.next" }));
    await screen.findByText("person-25");
    await userEvent.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "common.delete" }),
    );
    expect(await screen.findByText("admin.deleteSuccessorLabel")).toBeTruthy();
    expect(api.deleteUser).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: /admin.backToUsers/ }),
    );
    expect(screen.getByText("person-25").closest("[hidden]")).toBeNull();
  });

  it("goes back a page when the last one is empty", async () => {
    render(<UsersPlace />);
    await screen.findByText("person-00");
    await userEvent.click(screen.getByRole("button", { name: "common.next" }));
    await screen.findByText("person-25");
    left = everyone.slice(0, 25);
    await userEvent.click(
      screen.getByRole("button", { name: "common.refresh" }),
    );
    expect(await screen.findByText("person-00")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("person-25")).toBeNull());
  });
});
