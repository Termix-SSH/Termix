import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  t: (key: string) => key,
  save: vi.fn(async () => {}),
  values: {} as Record<string, unknown>,
  openTab: vi.fn(),
  run: vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined),
  merged: null as null | { macros: unknown[]; clear: () => void },
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: h.t }),
  useSettings: () => ({ values: h.values, save: h.save, loaded: true }),
  useTabs: () => ({ openSingletonTab: h.openTab }),
  usePluginId: () => "ssh-terminal",
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock(
  "@/features/ssh-terminal/macros/terminal-macros",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    runTerminalMacro: h.run,
    mergeLocalMacros: () => h.merged,
  }),
);

import { MacrosPanel } from "@/features/ssh-terminal/macros/MacrosPanel";
import { MacroTimeoutError } from "@/features/ssh-terminal/macros/terminal-macros";
import { registerSession } from "@/features/ssh-terminal/session-registry";
import type { TerminalHandle } from "@/features/ssh-terminal/terminal/terminal-types";

const macro = {
  id: "m1",
  name: "Deploy",
  description: "ship it",
  steps: [{ id: "s1", type: "send", text: "ls" }],
  createdAt: "",
  updatedAt: "",
};

let stop: (() => void) | null = null;
function withTerminal() {
  stop = registerSession({ id: "tab-1", hostId: 1, label: "web-1" }, {
    sendInput: vi.fn(),
    subscribeOutput: () => () => {},
  } as unknown as TerminalHandle);
}

beforeEach(() => {
  h.values = { macros: [macro], macrosAlwaysShowActions: true };
  h.merged = null;
  h.save.mockResolvedValue(undefined);
  h.run.mockResolvedValue(undefined);
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  stop?.();
  stop = null;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function show() {
  return render(
    <MacrosPanel
      targetTab={{ id: "tab-1" } as never}
      active
      setEditing={() => {}}
    />,
  );
}

describe("MacrosPanel", () => {
  it("lists macros and filters them by search", () => {
    show();
    expect(screen.getByText("Deploy")).toBeTruthy();
    expect(screen.getByText("ship it")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("macros.search"), {
      target: { value: "nothing" },
    });
    expect(screen.queryByText("Deploy")).toBeNull();
    expect(screen.getByText("macros.noMatches")).toBeTruthy();
  });

  it("shows the empty state with no macros", () => {
    h.values = {};
    show();
    expect(screen.getByText("macros.empty")).toBeTruthy();
  });

  it("opens the settings page", () => {
    show();
    fireEvent.click(screen.getByLabelText("macros.settingsTitle"));
    expect(h.openTab).toHaveBeenCalledWith("settings", {
      data: { section: "plugin:ssh-terminal" },
    });
  });

  it("moves macros a browser kept into the setting once", async () => {
    const clear = vi.fn();
    h.merged = { macros: [macro], clear };
    show();
    await vi.waitFor(() => expect(clear).toHaveBeenCalled());
    expect(h.save).toHaveBeenCalledWith({ macros: [macro] });
  });

  it("needs a name before saving a new macro", async () => {
    show();
    fireEvent.click(screen.getByLabelText("macros.create"));
    expect(screen.getByText("macros.noStepsTitle")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("macros.save"));
    });
    expect(h.toast.error).toHaveBeenCalledWith("macros.nameRequired");
    expect(h.save).not.toHaveBeenCalled();
  });

  it("adds a step from a menu of step types with icons and hints", () => {
    show();
    fireEvent.click(screen.getByLabelText("macros.create"));
    const [headerAdd] = screen.getAllByRole("button", {
      name: "macros.addStep",
    });
    fireEvent.pointerDown(headerAdd, { button: 0, ctrlKey: false });
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(5);
    for (const item of items) {
      expect(item.querySelector("svg")).not.toBeNull();
      expect(item.textContent).toMatch(/macros\.stepTypes\.\w+\.help/);
    }
    fireEvent.click(
      screen.getByRole("menuitem", { name: /macros\.stepTypes\.delay\.label/ }),
    );
    expect(screen.queryByText("macros.noStepsTitle")).toBeNull();
    expect(screen.getByText("macros.stepTypes.delay.label")).toBeTruthy();
  });

  it("saves a new macro after the list", async () => {
    show();
    fireEvent.click(screen.getByLabelText("macros.create"));
    fireEvent.change(screen.getByPlaceholderText("macros.namePlaceholder"), {
      target: { value: "  Backup " },
    });
    fireEvent.change(
      screen.getByPlaceholderText("macros.descriptionPlaceholder"),
      {
        target: { value: "nightly" },
      },
    );
    await act(async () => {
      fireEvent.click(screen.getByText("macros.save"));
    });
    const saved = (h.save.mock.calls[0] as unknown[])[0] as {
      macros: Array<{ name: string; description: string }>;
    };
    expect(saved.macros).toHaveLength(2);
    expect(saved.macros[1]).toMatchObject({
      name: "Backup",
      description: "nightly",
    });
    expect(h.toast.success).toHaveBeenCalledWith("macros.saved");
  });

  it("updates an open macro and says when saving fails", async () => {
    show();
    fireEvent.click(screen.getByText("Deploy"));
    fireEvent.change(screen.getByPlaceholderText("macros.namePlaceholder"), {
      target: { value: "Deploy 2" },
    });
    h.save.mockRejectedValueOnce(new Error("locked"));
    await act(async () => {
      fireEvent.click(screen.getByText("macros.save"));
    });
    expect(h.toast.error).toHaveBeenCalledWith("locked");
    await act(async () => {
      fireEvent.click(screen.getByText("macros.save"));
    });
    const saved = (h.save.mock.calls[1] as unknown[])[0] as {
      macros: Array<{ name: string }>;
    };
    expect(saved.macros).toEqual([
      expect.objectContaining({ id: "m1", name: "Deploy 2" }),
    ]);
  });

  it("deletes a macro after asking", async () => {
    show();
    await act(async () => {
      fireEvent.click(screen.getAllByLabelText("macros.delete")[0]);
    });
    await vi.waitFor(() =>
      expect(h.toast.success).toHaveBeenCalledWith("macros.deleted"),
    );
    expect(h.save).toHaveBeenCalledWith({ macros: [] });
  });

  it("keeps the macro when the user says no", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    show();
    await act(async () => {
      fireEvent.click(screen.getAllByLabelText("macros.delete")[0]);
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it("says a terminal is needed to run", async () => {
    show();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    expect(h.toast.error).toHaveBeenCalledWith("macros.needTerminal");
    expect(h.run).not.toHaveBeenCalled();
  });

  it("asks once, then runs in the open terminal", async () => {
    withTerminal();
    show();
    expect(screen.queryByText(/web-1/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    await vi.waitFor(() =>
      expect(h.toast.success).toHaveBeenCalledWith("macros.completed"),
    );
    expect(window.confirm).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(2));
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  it("does not run when the user says no", async () => {
    withTerminal();
    vi.mocked(window.confirm).mockReturnValue(false);
    show();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    expect(h.run).not.toHaveBeenCalled();
  });

  it("reports a timeout and other failures", async () => {
    withTerminal();
    show();
    h.run.mockRejectedValueOnce(new MacroTimeoutError("\\$"));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    await vi.waitFor(() =>
      expect(h.toast.error).toHaveBeenCalledWith("macros.timedOut"),
    );
    h.run.mockRejectedValueOnce(new Error(""));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    await vi.waitFor(() =>
      expect(h.toast.error).toHaveBeenCalledWith("macros.failed"),
    );
  });

  it("stops a running macro", async () => {
    withTerminal();
    let signal: AbortSignal | undefined;
    h.run.mockImplementation(
      (_m: unknown, _io: unknown, opts: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          signal = opts.signal;
          opts.signal.addEventListener("abort", () =>
            reject(new DOMException("x", "AbortError")),
          );
        }),
    );
    show();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.run"));
    });
    expect(await screen.findByText("macros.running")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("macros.stop"));
    });
    expect(signal?.aborted).toBe(true);
    await vi.waitFor(() =>
      expect(screen.queryByText("macros.running")).toBeNull(),
    );
    expect(h.toast.error).not.toHaveBeenCalled();
  });

  it("runs from the open macro footer", async () => {
    withTerminal();
    show();
    fireEvent.click(screen.getByText("Deploy"));
    const footerRun = screen
      .getAllByText("macros.run")
      .find((el) => el.closest("button")?.textContent === "macros.run");
    await act(async () => {
      fireEvent.click(footerRun!);
    });
    await vi.waitFor(() => expect(h.run).toHaveBeenCalled());
  });
});
