import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Host } from "@/types/ui-types";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/rbac-api")>()),
  getFolderAuthOverride: api.get,
  setFolderAuthOverride: api.put,
}));
vi.mock("@/components/select", () => ({
  Select: (props: React.SelectHTMLAttributes<HTMLSelectElement>) => (
    <select {...props} />
  ),
}));
vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCredentials: vi.fn(async () => [
    { id: 7, name: "Windows", username: "alice", authType: "password" },
  ]),
}));

import { FolderAuthOverrideModal } from "@/sidebar/FolderAuthOverrideModal";

const host = { id: "42", name: "win", isShared: true } as unknown as Host;

function open(protocols = ["ssh", "rdp"]) {
  const onOpenChange = vi.fn();
  render(
    <FolderAuthOverrideModal
      open
      onOpenChange={onOpenChange}
      folder="Work / Windows"
      sampleHost={host}
      protocols={protocols}
    />,
  );
  return onOpenChange;
}

const credential = () =>
  screen.findByLabelText("hosts.sharing.authOverrideCredentialLabel");

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation(async (_folder: string, protocol: string) => ({
    credentialId: protocol === "rdp" ? 7 : null,
  }));
  api.put.mockResolvedValue({ success: true });
});

describe("the personal login of a folder", () => {
  it("reads and saves the login of the picked protocol", async () => {
    const onOpenChange = open();
    expect(((await credential()) as HTMLSelectElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("hosts.protocol"), {
      target: { value: "rdp" },
    });
    await waitFor(async () =>
      expect(((await credential()) as HTMLSelectElement).value).toBe("7"),
    );
    expect(api.get).toHaveBeenLastCalledWith("Work / Windows", "rdp", null);
    fireEvent.change(await credential(), { target: { value: "" } });
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.put).toHaveBeenCalledWith("Work / Windows", "rdp", null, null);
  });

  it("has no picker when the hosts only have one protocol", async () => {
    open(["ssh"]);
    await credential();
    expect(screen.queryByLabelText("hosts.protocol")).toBeNull();
  });

  it("says when the login could not be read", async () => {
    api.get.mockRejectedValue(new Error("down"));
    open();
    expect(
      await screen.findByText("hosts.sharing.authOverrideLoadError"),
    ).toBeTruthy();
  });
});
