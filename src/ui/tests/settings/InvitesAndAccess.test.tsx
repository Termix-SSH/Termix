import {
  beforeAll,
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SurfaceScope } from "@/components/surface/surface-scope";

const api = vi.hoisted(() => ({
  listUserInvites: vi.fn(async () => [] as unknown[]),
  createUserInvite: vi.fn(async () => ({
    id: "i1",
    token: "tmi_secret",
    expiresAt: "2099-01-01T00:00:00.000Z",
  })),
  revokeUserInvite: vi.fn(async () => {}),
  inviteLink: vi.fn((token: string) => `https://termix.test/?invite=${token}`),
  getAccessReview: vi.fn(async () => ({
    shares: [
      {
        kind: "host",
        accessId: 1,
        targetId: "1",
        targetName: "web-1",
        ownerId: "o",
        ownerUsername: "owner",
        granteeUserId: "u2",
        granteeUsername: "bob",
        granteeRoleId: null,
        granteeRoleName: null,
        permissionLevel: "view",
        grantedBy: "o",
        grantedByUsername: "owner",
        createdAt: "2026-11-01T00:00:00.000Z",
        expiresAt: null,
        lastAccessedAt: null,
      },
    ],
    total: 1,
  })),
  downloadAccessReviewCsv: vi.fn(async () => new Blob(["a"])),
  getUserList: vi.fn(async () => ({ users: [] })),
}));

vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/user-management-api")>()),
  getUserList: api.getUserList,
}));
vi.mock("@/api/user-lifecycle-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...api,
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { Invites } = await import("@/settings/server/users/Invites");
const { AccessReview } = await import("@/settings/server/users/AccessReview");

const originalScroll = HTMLElement.prototype.scrollIntoView;
beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterAll(() => {
  HTMLElement.prototype.scrollIntoView = originalScroll;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Invites", () => {
  it("makes an invite and shows its link once", async () => {
    render(
      <SurfaceScope>
        <Invites roles={[]} canManage isAdmin />
      </SurfaceScope>,
    );
    await userEvent.click(screen.getByText("admin.inviteCreate"));
    const buttons = screen.getAllByText("admin.inviteCreate");
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(
        screen.getByDisplayValue("https://termix.test/?invite=tmi_secret"),
      ).toBeTruthy(),
    );
    expect(api.createUserInvite).toHaveBeenCalledWith(
      expect.objectContaining({ makeAdmin: false, maxUses: 1, roleIds: [] }),
    );
  });

  it("hides the admin switch from non-admins", async () => {
    render(
      <SurfaceScope>
        <Invites roles={[]} canManage isAdmin={false} />
      </SurfaceScope>,
    );
    await userEvent.click(screen.getByText("admin.inviteCreate"));
    expect(screen.queryByText("admin.inviteMakeAdmin")).toBeNull();
  });
});

describe("AccessReview", () => {
  it("lists shares and filters by kind", async () => {
    render(
      <SurfaceScope>
        <AccessReview roles={[]} />
      </SurfaceScope>,
    );
    expect(await screen.findByText("web-1")).toBeTruthy();
    screen.getByLabelText("admin.accessKind").focus();
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.click(
      await screen.findByRole("option", { name: "admin.accessKind_folder" }),
    );
    await waitFor(() =>
      expect(api.getAccessReview).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "folder" }),
      ),
    );
  });

  it("keeps to one user on a user's page", async () => {
    render(
      <SurfaceScope>
        <AccessReview roles={[]} userId="u2" />
      </SurfaceScope>,
    );
    await waitFor(() =>
      expect(api.getAccessReview).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "u2" }),
      ),
    );
    expect(screen.queryByLabelText("admin.accessUser")).toBeNull();
  });

  it("says when the shares could not be loaded, and tries again", async () => {
    api.getAccessReview.mockRejectedValueOnce(new Error("offline"));
    render(
      <SurfaceScope>
        <AccessReview roles={[]} />
      </SurfaceScope>,
    );
    expect(await screen.findByText("settings.loadFailed")).toBeTruthy();
    expect(screen.queryByText("admin.accessEmpty")).toBeNull();
    await userEvent.click(screen.getByText("settings.tryAgain"));
    expect(await screen.findByText("web-1")).toBeTruthy();
    expect(screen.queryByText("settings.loadFailed")).toBeNull();
    // The level in words, not the stored name.
    expect(screen.getByText("hosts.sharing.levels.view.label")).toBeTruthy();
  });
});
