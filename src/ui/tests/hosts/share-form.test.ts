import { expect, it, vi } from "vitest";
import {
  loadShareRecipients,
  shareHours,
  shareTargets,
} from "@/hosts/share-form";

vi.mock("@/api/user-management-api", () => ({
  getUserList: async () => ({
    users: [
      { userId: "1", username: "me" },
      { userId: "2", username: "sam" },
    ],
  }),
}));
vi.mock("@/api/rbac-api", () => ({
  getRoles: async () => ({
    roles: [
      { id: 1, name: "admin", isSystem: true },
      { id: 2, name: "ops", displayName: "Ops", isSystem: false },
    ],
  }),
}));
vi.mock("@/api/auth-api", () => ({
  getUserInfo: async () => ({ userId: "1" }),
}));

it("offers other users and the roles people made", async () => {
  expect(await loadShareRecipients()).toEqual({
    users: [{ id: "2", username: "sam" }],
    roles: [{ id: 2, name: "ops", displayName: "Ops" }],
  });
});

it("reads how long a share lasts", () => {
  expect(shareHours("never", "")).toBeUndefined();
  expect(shareHours("sevenDays", "")).toBe(168);
  expect(shareHours("custom", "5")).toBe(5);
  expect(shareHours("custom", "0")).toBeUndefined();
  expect(shareHours("custom", "soon")).toBeUndefined();
});

it("names every pick as a target", () => {
  expect(shareTargets(new Set(["a"]), new Set([4]))).toEqual([
    { type: "user", id: "a" },
    { type: "role", id: 4 },
  ]);
});
