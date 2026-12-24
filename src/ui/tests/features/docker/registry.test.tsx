import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  savedLogins: vi.fn(async () => ({
    logins: [{ registry: "ghcr.io", credentialId: 3 }],
  })),
  logIn: vi.fn(async () => ({ success: true })),
  logOut: vi.fn(async () => ({ success: true })),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/docker/docker-api", () => ({ useDockerApi: () => api }));
vi.mock("@/api/credentials-api", () => ({
  getCredentials: vi.fn(async () => [
    { id: 3, name: "hub", username: "me", authType: "password" },
    { id: 4, name: "a key", username: "me", authType: "key" },
  ]),
}));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({
    open,
    children,
    footer,
  }: {
    open: boolean;
    children: React.ReactNode;
    footer: React.ReactNode;
  }) =>
    open ? (
      <div>
        {children}
        {footer}
      </div>
    ) : null,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));

import { emptyLogin, toLoginChoice } from "@/features/docker/registry/login";
import { RegistryLogins } from "@/features/docker/registry/RegistryLogins";

describe("registry logins", () => {
  it("sends only what the chosen way of logging in needs", () => {
    const form = {
      ...emptyLogin(),
      credentialId: "3",
      username: " me ",
      password: "pw",
    };
    expect(toLoginChoice(form)).toBeUndefined();
    expect(toLoginChoice({ ...form, mode: "credential" })).toEqual({
      credentialId: 3,
      remember: true,
      keep: false,
    });
    expect(toLoginChoice({ ...form, mode: "typed" })).toEqual({
      username: "me",
      password: "pw",
      keep: false,
    });
  });

  it("lists saved logins by credential name and forgets one", async () => {
    render(<RegistryLogins sessionId="s1" open onOpenChange={vi.fn()} />);
    expect(await screen.findByText("hub")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("docker.registry.forget"));
    await waitFor(() =>
      expect(api.logOut).toHaveBeenCalledWith("s1", "ghcr.io"),
    );
  });
});
