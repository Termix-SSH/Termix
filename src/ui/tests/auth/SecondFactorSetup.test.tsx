import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getUserInfo: vi.fn(async () => ({
    restriction: "second-factor-setup" as string | null,
  })),
}));

vi.mock("@/main-axios", () => api);
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/sidebar/AuthEnrollmentSections", () => ({
  AuthEnrollmentSections: ({ factorsOnly }: { factorsOnly?: boolean }) => (
    <div data-testid="factors">{factorsOnly ? "factors only" : "all"}</div>
  ),
}));

const { SecondFactorSetup } = await import("@/auth/SecondFactorSetup");
const { needsSecondFactorSetup } = await import("@/auth/second-factor-setup");

beforeEach(() => {
  vi.useFakeTimers();
  api.getUserInfo.mockReset();
  api.getUserInfo.mockResolvedValue({ restriction: "second-factor-setup" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("needsSecondFactorSetup", () => {
  it("is true only for a setup session", async () => {
    expect(await needsSecondFactorSetup()).toBe(true);
    api.getUserInfo.mockResolvedValue({ restriction: null });
    expect(await needsSecondFactorSetup()).toBe(false);
  });

  it("is false when the check fails", async () => {
    api.getUserInfo.mockRejectedValue(new Error("offline"));
    expect(await needsSecondFactorSetup()).toBe(false);
  });
});

describe("SecondFactorSetup", () => {
  it("shows the factor setup and a way out", () => {
    const onLogout = vi.fn();
    render(<SecondFactorSetup onDone={vi.fn()} onLogout={onLogout} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("auth.factorSetup.title")).toBeTruthy();
    expect(screen.getByTestId("factors").textContent).toBe("factors only");
    fireEvent.click(screen.getByText("auth.factorSetup.signOut"));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("opens the app once a factor is set up", async () => {
    const onDone = vi.fn();
    render(<SecondFactorSetup onDone={onDone} onLogout={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(onDone).not.toHaveBeenCalled();
    api.getUserInfo.mockResolvedValue({ restriction: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stops watching after it closes", async () => {
    const onDone = vi.fn();
    const { unmount } = render(
      <SecondFactorSetup onDone={onDone} onLogout={vi.fn()} />,
    );
    unmount();
    api.getUserInfo.mockResolvedValue({ restriction: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onDone).not.toHaveBeenCalled();
  });
});
