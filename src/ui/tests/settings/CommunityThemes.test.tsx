import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  response: null as Record<string, unknown> | null,
  current: "dark",
  list: vi.fn(),
  get: vi.fn(),
  chooseCommunity: vi.fn(async (_id: string, _theme: unknown) => {}),
  chooseOwn: vi.fn(async (_patch: unknown) => {}),
  chooseTheme: vi.fn(),
  confirm: vi.fn(async () => true),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/api/look-api", () => ({
  listCommunityThemes: m.list,
  getCommunityTheme: m.get,
}));
vi.mock("@/look/theme-choice", () => ({
  useLookState: () => ({ loaded: true, response: m.response }),
  chooseCommunityTheme: m.chooseCommunity,
  chooseOwnLook: m.chooseOwn,
}));
vi.mock("@/look/use-look-theme", () => ({
  useChooseTheme: () => m.chooseTheme,
}));
vi.mock("@/components/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ theme: m.current }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));

import { CommunityThemes } from "@/settings/you/CommunityThemes";

const preview = {
  background: "#101010",
  panel: "#111111",
  text: "#eeeeee",
  accent: "#00ff00",
};
const entries = [
  { id: "evergreen", name: "Evergreen", author: "Ann", base: "dark", preview },
  { id: "paper", name: "Paper", author: "Bo", base: "light", preview },
];
const theme = { format: 1, name: "Evergreen", base: "dark", tokens: {} };

beforeEach(() => {
  vi.clearAllMocks();
  m.response = null;
  m.current = "dark";
  m.list.mockResolvedValue(entries);
  m.get.mockResolvedValue(theme);
});

const applyButtons = () =>
  screen.getAllByRole("button", { name: "communityThemes.apply" });

describe("CommunityThemes", () => {
  it("lists themes with their author and searches them", async () => {
    render(<CommunityThemes />);
    expect(await screen.findByText("Evergreen")).toBeTruthy();
    expect(screen.getByText("Bo | looks.theme.light")).toBeTruthy();
    const search = screen.getByPlaceholderText("communityThemes.search");
    fireEvent.change(search, { target: { value: "bo" } });
    expect(screen.queryByText("Evergreen")).toBeNull();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("communityThemes.none")).toBeTruthy();
  });

  it("applies a theme: stores a copy, then picks it", async () => {
    render(<CommunityThemes />);
    await screen.findByText("Evergreen");
    fireEvent.click(applyButtons()[0]);
    await waitFor(() =>
      expect(m.chooseTheme).toHaveBeenCalledWith("community"),
    );
    expect(m.chooseCommunity).toHaveBeenCalledWith("evergreen", theme);
  });

  it("marks the theme in use", async () => {
    m.current = "community";
    m.response = { community: { id: "evergreen", theme } };
    render(<CommunityThemes />);
    const button = await screen.findByRole("button", {
      name: "communityThemes.applied",
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(applyButtons()).toHaveLength(1);
  });

  it("copies a theme into the own theme, asking before replacing one", async () => {
    m.response = { own: { name: "Mine" } };
    m.confirm.mockResolvedValueOnce(false);
    render(<CommunityThemes />);
    const row = (await screen.findByText("Evergreen")).closest(
      "[data-slot=list-row]",
    )!;
    const pick = async () => {
      fireEvent.contextMenu(row);
      fireEvent.click(
        await screen.findByRole("menuitem", {
          name: "communityThemes.useAsOwn",
        }),
      );
    };
    await pick();
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(1));
    expect(m.chooseOwn).not.toHaveBeenCalled();
    await pick();
    await waitFor(() => expect(m.chooseTheme).toHaveBeenCalledWith("own"));
    expect(m.chooseOwn).toHaveBeenCalledWith({ theme });
    expect(m.toast.success).toHaveBeenCalled();
  });

  it("says when the registry can't be reached and tries again", async () => {
    m.list.mockRejectedValueOnce(new Error("502"));
    render(<CommunityThemes />);
    expect(await screen.findByText("communityThemes.unreachable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "connection.retry" }));
    expect(await screen.findByText("Evergreen")).toBeTruthy();
  });

  it("reports a theme it could not get or save", async () => {
    m.get.mockRejectedValueOnce(new Error("502"));
    m.chooseCommunity.mockRejectedValueOnce(new Error("500"));
    render(<CommunityThemes />);
    await screen.findByText("Evergreen");
    fireEvent.click(applyButtons()[0]);
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledTimes(1));
    expect(m.chooseCommunity).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((applyButtons()[0] as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(applyButtons()[0]);
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledTimes(2));
    expect(m.chooseTheme).not.toHaveBeenCalled();
  });
});
