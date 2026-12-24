import { beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  listSSHFiles: list,
}));

import { listAfterConnect } from "@/features/file-manager/first-listing";

const failed = (error: string) =>
  Object.assign(new Error(error), {
    response: { status: 400, data: { error } },
  });

describe("the first listing after connecting", () => {
  beforeEach(() => {
    list.mockReset();
  });

  it("lists again when another tab replaced the session", async () => {
    const answer = { files: [], path: "/home/me" };
    list
      .mockRejectedValueOnce(failed("SSH connection not established"))
      .mockResolvedValueOnce(answer);
    await expect(listAfterConnect("1", ".", [0, 0])).resolves.toBe(answer);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("gives up when no session comes back", async () => {
    list.mockRejectedValue(failed("SSH connection not established"));
    await expect(listAfterConnect("1", ".", [0, 0])).rejects.toThrow(
      "SSH connection not established",
    );
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("reports any other failure at once", async () => {
    list.mockRejectedValue(failed("Permission denied"));
    await expect(listAfterConnect("1", ".", [0, 0])).rejects.toThrow(
      "Permission denied",
    );
    expect(list).toHaveBeenCalledTimes(1);
  });
});
