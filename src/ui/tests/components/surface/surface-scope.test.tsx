import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  BorrowedSurface,
  InlineView,
  LendSurface,
  PanePrompt,
  SurfaceScope,
} from "@/components/surface/surface-scope";
import {
  type ConfirmOptions,
  questionAsked,
  useConfirm,
} from "@/components/surface/surface-hooks";

afterEach(cleanup);

function Asker({
  options,
  onResult,
}: {
  options: ConfirmOptions;
  onResult: (ok: boolean) => void;
}) {
  const confirm = useConfirm();
  return (
    <button onClick={() => void confirm(options).then(onResult)}>ask</button>
  );
}

describe("useConfirm", () => {
  it("says a question is coming, so menus can get out of the way", () => {
    const heard = vi.fn();
    const stop = questionAsked.subscribe(heard);
    render(
      <SurfaceScope>
        <Asker options={{ title: "Close web-01?" }} onResult={vi.fn()} />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("ask"));
    expect(heard).toHaveBeenCalledOnce();
    stop();
  });

  it("resolves true when confirmed with Enter", async () => {
    const onResult = vi.fn();
    render(
      <SurfaceScope>
        <Asker options={{ title: "Delete web-01?" }} onResult={onResult} />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("ask"));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Delete web-01?")).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter" });
    });
    expect(onResult).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("draws a checkbox that changes the text and reports its state", async () => {
    const onResult = vi.fn();
    const onChange = vi.fn();
    render(
      <SurfaceScope>
        <Asker
          options={{
            title: "Delete 2 items?",
            description: "They go to the trash.",
            confirmLabel: "Move to trash",
            checkbox: {
              label: "Delete permanently",
              checked: false,
              onChange,
              checkedDescription: "They can't be restored.",
              checkedConfirmLabel: "Delete permanently now",
            },
          }}
          onResult={onResult}
        />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("ask"));
    expect(screen.getByText("They go to the trash.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Delete permanently"));
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByText("They can't be restored.")).toBeTruthy();
    expect(screen.getByText("Delete permanently now")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("Delete permanently now"));
    });
    expect(onResult).toHaveBeenCalledWith(true);
  });

  it("resolves false on Esc and on Cancel", async () => {
    const onResult = vi.fn();
    render(
      <SurfaceScope>
        <Asker options={{ title: "Remove?" }} onResult={onResult} />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("ask"));
    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(onResult).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByText("ask"));
    await act(async () => {
      fireEvent.click(screen.getByText("common.cancel"));
    });
    expect(onResult).toHaveBeenCalledTimes(2);
    expect(onResult).toHaveBeenLastCalledWith(false);
  });

  it("stops Enter from reaching anything listening underneath", async () => {
    const underneath = vi.fn();
    window.addEventListener("keydown", underneath);
    render(
      <SurfaceScope>
        <Asker options={{ title: "Close?" }} onResult={() => {}} />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("ask"));
    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter" });
    });
    expect(underneath).not.toHaveBeenCalled();
    window.removeEventListener("keydown", underneath);
  });

  it("uses a neutral confirm button when not destructive", () => {
    render(
      <SurfaceScope>
        <Asker
          options={{ title: "Apply?", destructive: false }}
          onResult={() => {}}
        />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("ask"));
    expect(screen.getByText("common.confirm")).toBeTruthy();
  });
});

function Editor({ onBeforeClose }: { onBeforeClose?: () => boolean }) {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      <InlineView
        open={open}
        onOpenChange={setOpen}
        title="Edit folder"
        onBeforeClose={onBeforeClose}
      >
        <span>folder form</span>
        <button onClick={() => setNested(true)}>nested</button>
        <InlineView open={nested} onOpenChange={setNested} title="Pick icon">
          <span>icon grid</span>
        </InlineView>
      </InlineView>
    </>
  );
}

describe("InlineView", () => {
  it("takes over the surface, one view over the other", () => {
    render(
      <SurfaceScope>
        <Editor />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("open"));
    expect(screen.getByText("folder form")).toBeTruthy();

    fireEvent.click(screen.getByText("nested"));
    expect(screen.getByText("icon grid")).toBeTruthy();
  });

  it("goes back one view at a time", async () => {
    render(
      <SurfaceScope>
        <Editor />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByText("nested"));
    const backs = screen.getAllByRole("button", { name: "common.back" });
    await act(async () => {
      fireEvent.click(backs[backs.length - 1]);
    });
    expect(screen.queryByText("icon grid")).toBeNull();
    expect(screen.getByText("folder form")).toBeTruthy();
  });

  it("marks itself so a background plugin frame is shown over the page", () => {
    render(
      <SurfaceScope>
        <Editor />
      </SurfaceScope>,
    );
    expect(document.querySelector("[data-overlay]")).toBeNull();
    fireEvent.click(screen.getByText("open"));
    expect(
      screen.getByText("folder form").closest("[data-overlay]"),
    ).not.toBeNull();
  });

  it("pulls focus back when the covered page takes it, so Escape still works", async () => {
    render(
      <SurfaceScope>
        <Editor />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("open"));
    const opener = screen.getByText("open");
    await act(async () => {
      opener.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const root = screen
      .getByText("folder form")
      .closest("[data-slot='sub-page']");
    expect(document.activeElement).toBe(root);
    await act(async () => {
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    });
    expect(screen.queryByText("folder form")).toBeNull();
  });

  it("stays open when the close guard says no", async () => {
    render(
      <SurfaceScope>
        <Editor onBeforeClose={() => false} />
      </SurfaceScope>,
    );
    fireEvent.click(screen.getByText("open"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "common.back" }));
    });
    expect(screen.getByText("folder form")).toBeTruthy();
  });
});

describe("PanePrompt", () => {
  it("dims the pane by default and closes on a backdrop click", () => {
    const onCancel = vi.fn();
    render(
      <PanePrompt open title="Title" onCancel={onCancel}>
        <p>body</p>
      </PanePrompt>,
    );
    const card = screen.getByRole("dialog", { name: "Title" });
    const layer = card.parentElement!;
    expect(layer.className).toContain("z-50");
    fireEvent.mouseDown(card);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.mouseDown(layer);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("covers a connecting surface with an opaque layer", () => {
    render(
      <PanePrompt
        open
        title="Login"
        layer="connection"
        backgroundColor="rgb(1, 2, 3)"
      />,
    );
    const layer = screen.getByRole("dialog", { name: "Login" }).parentElement!;
    expect(layer.className).toContain("z-500");
    expect(layer.style.backgroundColor).toBe("rgb(1, 2, 3)");
  });

  it("renders nothing when closed", () => {
    render(<PanePrompt open={false} title="Hidden" />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the page under a view", () => {
  it("is out of reach for screen readers until the view closes", () => {
    vi.useFakeTimers();
    try {
      const page = (open: boolean) => (
        <SurfaceScope>
          <button>under</button>
          <InlineView open={open} onOpenChange={() => {}} title="On top">
            <button>inside</button>
          </InlineView>
        </SurfaceScope>
      );
      const view = render(page(false));
      expect(screen.getByText("under").closest("[inert]")).toBeNull();
      view.rerender(page(true));
      act(() => void vi.advanceTimersByTime(400));
      expect(screen.getByText("under").closest("[inert]")).toBeTruthy();
      expect(screen.getByText("inside").closest("[inert]")).toBeNull();
      view.rerender(page(false));
      expect(screen.getByText("under").closest("[inert]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

function Shell({ place }: { place: string }) {
  return (
    <>
      <SurfaceScope kind="tab">
        <LendSurface />
        <span>hosts table</span>
      </SurfaceScope>
      <BorrowedSurface place={place}>
        <Editor />
      </BorrowedSurface>
    </>
  );
}

describe("views opened outside any surface", () => {
  it("open in the lent surface and close when the place changes", async () => {
    const { rerender } = render(<Shell place="hosts" />);
    await act(async () => fireEvent.click(screen.getByText("open")));
    const surface = screen.getByText("hosts table").closest("[data-surface]");
    expect(surface?.contains(screen.getByText("folder form"))).toBe(true);

    await act(async () => rerender(<Shell place="terminal" />));
    expect(screen.queryByText("folder form")).toBeNull();
  });

  it("ask their questions there too, not in a browser box", async () => {
    const browserBox = vi.spyOn(window, "confirm");
    render(
      <>
        <SurfaceScope kind="tab">
          <LendSurface />
        </SurfaceScope>
        <BorrowedSurface place="hosts">
          <Asker options={{ title: "Update them?" }} onResult={() => {}} />
        </BorrowedSurface>
      </>,
    );
    await act(async () => fireEvent.click(screen.getByText("ask")));
    expect(screen.getByText("Update them?")).toBeTruthy();
    expect(browserBox).not.toHaveBeenCalled();
  });

  it("are a modal dialog when nothing is lent", async () => {
    render(<Editor />);
    await act(async () => fireEvent.click(screen.getByText("open")));
    const dialog = screen.getByRole("dialog", { name: "Edit folder" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });
});
