import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const status = vi.fn();
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, vars?: { address?: string }) =>
      vars?.address ? `${key} ${vars.address}` : key,
  }),
}));
vi.mock("@/features/remote-desktop/guacamole-api", () => ({
  getGuacdStatus: (...args: unknown[]) => status(...args),
}));

import { GuacdCheck } from "@/features/remote-desktop/GuacdCheck";

const props = {
  pluginId: "remote-desktop",
  values: {},
  setValue: () => {},
  running: true,
};

describe("GuacdCheck", () => {
  beforeEach(() => status.mockReset());

  it("says guacd answers at the saved address", async () => {
    status.mockResolvedValue({
      enabled: true,
      engine: "guacd",
      guacd: { host: "guacd", port: 4822, status: "connected" },
    });
    render(<GuacdCheck {...props} />);
    fireEvent.click(screen.getByRole("button"));
    expect((await screen.findByRole("status")).textContent).toBe(
      "onboarding.guacdConnected guacd:4822",
    );
    expect(status).toHaveBeenCalledWith("local");
  });

  it("says when guacd does not answer", async () => {
    status.mockResolvedValue({
      enabled: true,
      engine: "guacd",
      guacd: { host: "guacd", port: 4822, status: "disconnected" },
    });
    render(<GuacdCheck {...props} />);
    fireEvent.click(screen.getByRole("button"));
    expect((await screen.findByRole("status")).textContent).toBe(
      "onboarding.guacdMissing guacd:4822",
    );
  });

  it("says the built-in engine needs no guacd", async () => {
    status.mockResolvedValue({
      enabled: true,
      engine: "builtin",
      guacd: { status: "connected" },
    });
    render(<GuacdCheck {...props} />);
    fireEvent.click(screen.getByRole("button"));
    expect((await screen.findByRole("status")).textContent).toBe(
      "onboarding.guacdBuiltin",
    );
  });

  it("says when the check fails", async () => {
    status.mockImplementation(() => Promise.resolve(null));
    render(<GuacdCheck {...props} />);
    fireEvent.click(screen.getByRole("button"));
    expect((await screen.findByRole("status")).textContent).toBe(
      "onboarding.guacdCheckFailed",
    );
  });
});
