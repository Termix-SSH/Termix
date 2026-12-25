import { expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", () => ({
  authApi: { post },
  forgetClientAuth: vi.fn(),
  handleApiError: vi.fn(),
  markUserAuthenticated: vi.fn(),
}));

import { loginUser } from "@/api/auth-api";

it("a password login says which second factors the account has", async () => {
  const answer = {
    success: true,
    requires_totp: true,
    requires_second_factor: true,
    temp_token: "pending",
    second_factors: [{ id: "totp", pluginId: "totp", labelKey: "factor" }],
  };
  post.mockResolvedValue({ data: answer });
  expect(await loginUser("alice", "pw")).toEqual(answer);
});
