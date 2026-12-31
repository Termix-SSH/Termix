import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/sync/sync/api", () => ({
  probeServer: vi.fn(),
  getLinkPreview: vi.fn(),
  completeLink: vi.fn(),
  reloginLink: vi.fn(),
}));
vi.mock("@/features/sync/sync/ElectronLoginForm", () => ({
  ElectronLoginForm: () => null,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { SurfaceScope } = await import("@/components/surface/surface-scope");
const { LinkServerDialog } =
  await import("@/features/sync/sync/LinkServerDialog");
const { forgetLastLinkTarget } =
  await import("@/features/sync/sync/last-link-target");

afterEach(() => {
  cleanup();
  forgetLastLinkTarget();
});

describe("LinkServerDialog", () => {
  it("opens inline in the surface instead of a popup", () => {
    render(
      <SurfaceScope kind="tab">
        <LinkServerDialog open onOpenChange={() => {}} onLinked={() => {}} />
      </SurfaceScope>,
    );
    expect(screen.getByText("sync.wizard.title")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the address and proxy headers when opened again (Termix#1995)", () => {
    const first = render(
      <SurfaceScope kind="tab">
        <LinkServerDialog open onOpenChange={() => {}} onLinked={() => {}} />
      </SurfaceScope>,
    );
    fireEvent.change(
      screen.getByPlaceholderText("https://termix.example.com"),
      {
        target: { value: "https://termix.lan" },
      },
    );
    first.unmount();

    render(
      <SurfaceScope kind="tab">
        <LinkServerDialog open onOpenChange={() => {}} onLinked={() => {}} />
      </SurfaceScope>,
    );
    expect(
      (
        screen.getByPlaceholderText(
          "https://termix.example.com",
        ) as HTMLInputElement
      ).value,
    ).toBe("https://termix.lan");
  });
});
