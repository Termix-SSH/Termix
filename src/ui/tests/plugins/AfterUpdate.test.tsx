import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import en from "@/locales/en.json";
import { AfterUpdateSection } from "@/plugins/AfterUpdate";
import { useAfterUpdate } from "@/plugins/use-after-update";
import type {
  AfterUpdateView,
  OldPluginEntry,
} from "@/api/plugins-after-update-api";

const api = vi.hoisted(() => ({
  getAfterUpdate: vi.fn(),
  restoreOldPlugin: vi.fn(),
  uploadOldPluginsFile: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("@/api/plugins-after-update-api", () => api);
vi.mock("sonner", () => ({ toast }));

function entry(
  id: string,
  status: OldPluginEntry["status"],
  extra: Partial<OldPluginEntry> = {},
): OldPluginEntry {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    status,
    used: status !== "off",
    group: 2,
    ...extra,
  };
}

function view(extra: Partial<AfterUpdateView> = {}): AfterUpdateView {
  return {
    fromVersion: "26.12",
    decidedAt: "2026-12-12T00:00:00.000Z",
    builtIn: [{ id: "snippets", name: "Snippets" }],
    plugins: [
      entry("notes", "back", { version: "1.1.1" }),
      entry("cron", "off"),
      entry("git", "failed", { error: "needs Termix 28" }),
      entry("vault", "waiting", { nextTryAt: "2026-12-12T01:00:00.000Z" }),
      entry("wall", "retired"),
    ],
    offlineFile: null,
    ...extra,
  };
}

async function renderSection(
  data: AfterUpdateView | null,
  onChanged = vi.fn(),
) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
  });
  render(
    <I18nextProvider i18n={i18n}>
      <AfterUpdateSection view={data} onChanged={onChanged} />
    </I18nextProvider>,
  );
  return onChanged;
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AfterUpdateSection", () => {
  it("shows a spinner until the view is there", async () => {
    await renderSection(null);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("groups old plugins and shows the full reason in a tooltip", async () => {
    await renderSection(view());
    expect(screen.getByText(/We're retiring official plugins/)).toBeTruthy();
    for (const title of [
      "Could not come back",
      "Coming back",
      "Came back",
      "Off",
      "Removed from Termix",
      "Built into Termix now",
    ])
      expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByTitle("needs Termix 28").textContent).toBe(
      "needs Termix 28",
    );
    expect(screen.getByText("Version 1.1.1")).toBeTruthy();
    expect(screen.getByText(/Next try at/)).toBeTruthy();
    expect(screen.getByText("Snippets")).toBeTruthy();
  });

  it("offers Turn on for off plugins and Retry for failed and waiting ones", async () => {
    await renderSection(view());
    expect(screen.getAllByRole("button", { name: "Turn on" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
  });

  it("turns a plugin on and says when it is back", async () => {
    api.restoreOldPlugin.mockResolvedValue(entry("cron", "back"));
    const onChanged = await renderSection(view());
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.restoreOldPlugin).toHaveBeenCalledWith("cron");
    expect(toast.success).toHaveBeenCalledWith("Cron is back");
  });

  it("says why a retry did not work", async () => {
    api.restoreOldPlugin.mockResolvedValue(
      entry("git", "failed", { error: "still too old" }),
    );
    await renderSection(view({ plugins: [entry("git", "failed")] }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not bring back Git: still too old",
      ),
    );
  });

  it("shows the server's error when the request fails", async () => {
    api.restoreOldPlugin.mockRejectedValue({
      response: { data: { error: "Plugin was not on before the update" } },
    });
    await renderSection(view({ plugins: [entry("git", "failed")] }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not bring back Git: Plugin was not on before the update",
      ),
    );
  });

  it("sends a picked old plugins file", async () => {
    api.uploadOldPluginsFile.mockResolvedValue(57);
    const onChanged = await renderSection(view());
    const input = screen.getByLabelText("Pick file") as HTMLInputElement;
    const file = new File(["tar"], "termix-old-plugins.tar");
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.uploadOldPluginsFile).toHaveBeenCalledWith(file);
    expect(toast.success).toHaveBeenCalledWith(
      "The file has 57 plugins. Bringing back what is waiting.",
    );
  });

  it("says when the file was refused", async () => {
    api.uploadOldPluginsFile.mockRejectedValue(new Error("not a tar"));
    await renderSection(view());
    fireEvent.change(screen.getByLabelText("Pick file"), {
      target: { files: [new File(["x"], "x.tar")] },
    });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not use the file: not a tar",
      ),
    );
  });

  it("names the file already in the data folder", async () => {
    await renderSection(view({ offlineFile: "termix-old-plugins.tar" }));
    expect(
      screen.getByText("Using termix-old-plugins.tar from the data folder."),
    ).toBeTruthy();
  });

  it("explains plugin retirement even without an upgrade version", async () => {
    await renderSection(view({ fromVersion: null }));
    expect(screen.getByText(/We're retiring official plugins/)).toBeTruthy();
  });
});

describe("useAfterUpdate", () => {
  it("loads once enabled and keeps null on a refused request", async () => {
    api.getAfterUpdate.mockRejectedValue(new Error("403"));
    const { result } = renderHook(() => useAfterUpdate(true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.view).toBeNull();
  });

  it("keeps the list when a later look fails", async () => {
    api.getAfterUpdate.mockResolvedValueOnce(view());
    const { result } = renderHook(() => useAfterUpdate(true));
    await waitFor(() => expect(result.current.view).not.toBeNull());
    api.getAfterUpdate.mockRejectedValueOnce(new Error("offline"));
    await act(() => result.current.reload());
    expect(result.current.view?.plugins).toHaveLength(5);
  });

  it("does not ask when disabled", () => {
    renderHook(() => useAfterUpdate(false));
    expect(api.getAfterUpdate).not.toHaveBeenCalled();
  });

  it("asks again while a plugin is still coming back", async () => {
    vi.useFakeTimers();
    api.getAfterUpdate.mockResolvedValue(
      view({ plugins: [entry("vault", "waiting")] }),
    );
    renderHook(() => useAfterUpdate(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.getAfterUpdate).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(api.getAfterUpdate).toHaveBeenCalledTimes(2);
  });
});
