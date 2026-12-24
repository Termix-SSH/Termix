import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DraggableWindow } from "@/features/file-manager/components/DraggableWindow";

function win(container: HTMLElement) {
  return container.firstElementChild as HTMLElement;
}

function handles(container: HTMLElement) {
  const el = win(container);
  const get = (cls: string) => el.querySelector<HTMLElement>(`.${cls}`)!;
  return {
    titleBar: el.firstElementChild as HTMLElement,
    top: get("cursor-n-resize"),
    bottom: get("cursor-s-resize"),
    left: get("cursor-w-resize"),
    right: get("cursor-e-resize"),
    topLeft: get("cursor-nw-resize"),
    topRight: get("cursor-ne-resize"),
    bottomLeft: get("cursor-sw-resize"),
    bottomRight: get("cursor-se-resize"),
  };
}

afterEach(() => {
  cleanup();
});

describe("DraggableWindow", () => {
  it("fits a screen narrower than its usual size", () => {
    const parent = vi
      .spyOn(HTMLElement.prototype, "offsetParent", "get")
      .mockReturnValue(document.body);
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(390);
    const height = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(700);
    const { container } = render(
      <DraggableWindow
        title="a"
        initialX={150}
        initialY={100}
        initialWidth={460}
        initialHeight={560}
        onClose={vi.fn()}
      >
        <p>body</p>
      </DraggableWindow>,
    );
    const { style } = win(container);
    expect([style.left, style.width, style.top, style.height]).toEqual([
      "0px",
      "390px",
      "100px",
      "560px",
    ]);
    parent.mockRestore();
    width.mockRestore();
    height.mockRestore();
  });

  it("shows its title and buttons", () => {
    const onClose = vi.fn();
    const onMinimize = vi.fn();
    const onMaximize = vi.fn();
    const onFocus = vi.fn();
    const { container } = render(
      <DraggableWindow
        title="notes.txt"
        onClose={onClose}
        onMinimize={onMinimize}
        onMaximize={onMaximize}
        onFocus={onFocus}
        titleActions={<span>extra</span>}
      >
        <p>body</p>
      </DraggableWindow>,
    );
    expect(screen.getByText("notes.txt")).toBeTruthy();
    expect(screen.getByText("extra")).toBeTruthy();
    expect(screen.getByText("body")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("common.minimize"));
    fireEvent.click(screen.getByLabelText("common.maximize"));
    fireEvent.click(screen.getByLabelText("common.close"));
    expect(onMinimize).toHaveBeenCalled();
    expect(onMaximize).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();
    fireEvent.click(win(container));
    expect(onFocus).toHaveBeenCalled();
    fireEvent.doubleClick(handles(container).titleBar);
    expect(onMaximize).toHaveBeenCalledTimes(2);
  });

  it("fills the area when maximized and ignores drags", () => {
    const { container } = render(
      <DraggableWindow
        title="t"
        label="Viewer"
        isMaximized
        onClose={() => {}}
        onMaximize={() => {}}
      >
        x
      </DraggableWindow>,
    );
    expect(screen.getByText("Viewer")).toBeTruthy();
    expect(screen.getByLabelText("common.restore")).toBeTruthy();
    expect(win(container).style.width).toBe("100%");
    expect(win(container).querySelector(".cursor-n-resize")).toBeNull();
    fireEvent.mouseDown(win(container).firstElementChild!, {
      clientX: 10,
      clientY: 10,
    });
    expect(document.body.style.cursor).toBe("");
  });

  it("drags inside the page", () => {
    const onFocus = vi.fn();
    const { container } = render(
      <DraggableWindow title="t" onClose={() => {}} onFocus={onFocus}>
        x
      </DraggableWindow>,
    );
    const h = handles(container);
    fireEvent.mouseDown(h.titleBar, { clientX: 100, clientY: 100 });
    expect(onFocus).toHaveBeenCalled();
    expect(document.body.style.cursor).toBe("grabbing");
    fireEvent.mouseMove(document, { clientX: 150, clientY: 180 });
    expect(win(container).style.left).toBe("150px");
    expect(win(container).style.top).toBe("180px");
    // Kept on screen and below the top bar.
    fireEvent.mouseMove(document, { clientX: -500, clientY: -500 });
    expect(win(container).style.left).toBe("0px");
    expect(win(container).style.top).toBe("49px");
    fireEvent.mouseUp(document);
    expect(document.body.style.cursor).toBe("");
    fireEvent.mouseMove(document, { clientX: 300, clientY: 300 });
    expect(win(container).style.left).toBe("0px");
  });

  it("moves and sizes with the arrow keys", () => {
    const { container } = render(
      <DraggableWindow title="t" onClose={() => {}}>
        x
      </DraggableWindow>,
    );
    const { titleBar } = handles(container);
    const { left, width } = win(container).style;
    fireEvent.keyDown(titleBar, { key: "ArrowRight" });
    expect(parseInt(win(container).style.left)).toBe(parseInt(left) + 20);
    fireEvent.keyDown(titleBar, { key: "ArrowLeft", shiftKey: true });
    expect(parseInt(win(container).style.width)).toBe(parseInt(width) - 20);
  });

  it("resizes from every edge and corner", () => {
    const onResize = vi.fn();
    const { container } = render(
      <DraggableWindow
        title="t"
        onClose={() => {}}
        onResize={onResize}
        initialX={200}
        initialY={200}
        initialWidth={400}
        initialHeight={300}
      >
        x
      </DraggableWindow>,
    );
    const el = win(container);
    const h = handles(container);
    const drag = (handle: HTMLElement, dx: number, dy: number) => {
      fireEvent.mouseDown(handle, { clientX: 500, clientY: 500 });
      fireEvent.mouseMove(document, { clientX: 500 + dx, clientY: 500 + dy });
      fireEvent.mouseUp(document);
    };
    drag(h.right, 50, 0);
    expect(el.style.width).toBe("450px");
    drag(h.bottom, 0, 40);
    expect(el.style.height).toBe("340px");
    drag(h.left, -30, 0);
    expect(el.style.width).toBe("480px");
    expect(el.style.left).toBe("170px");
    drag(h.top, 0, -20);
    expect(el.style.height).toBe("360px");
    expect(el.style.top).toBe("180px");
    // Past the minimum the far edge stays put.
    drag(h.left, 1000, 0);
    expect(el.style.width).toBe("300px");
    drag(h.top, 0, 1000);
    expect(el.style.height).toBe("200px");
    drag(h.topLeft, -10, -10);
    drag(h.topRight, 10, -10);
    drag(h.bottomLeft, -10, 10);
    drag(h.bottomRight, 10, 10);
    expect(onResize).toHaveBeenCalled();
  });

  it("sizes itself to fit the content it is told about", () => {
    const { container, rerender } = render(
      <DraggableWindow
        title="t"
        onClose={() => {}}
        targetSize={{ width: 300, height: 200 }}
      >
        x
      </DraggableWindow>,
    );
    const el = win(container);
    expect(el.style.width).toBe("350px");
    expect(el.style.height).toBe("350px");
    rerender(
      <DraggableWindow
        title="t"
        onClose={() => {}}
        targetSize={{ width: 5000, height: 5000 }}
      >
        x
      </DraggableWindow>,
    );
    expect(parseInt(el.style.width)).toBeLessThanOrEqual(1200);
    expect(parseInt(el.style.height)).toBeLessThanOrEqual(800);
    rerender(
      <DraggableWindow
        title="t"
        onClose={() => {}}
        minWidth={600}
        minHeight={500}
        targetSize={{ width: 10, height: 10 }}
      >
        x
      </DraggableWindow>,
    );
    expect(el.style.width).toBe("600px");
    expect(el.style.height).toBe("500px");
  });

  it("measures against its container when it has one", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      configurable: true,
      get() {
        return parent;
      },
    });
    Object.defineProperty(parent, "clientWidth", { value: 1000 });
    Object.defineProperty(parent, "clientHeight", { value: 1000 });
    try {
      const { container } = render(
        <DraggableWindow
          title="t"
          onClose={() => {}}
          targetSize={{ width: 100, height: 100 }}
        >
          x
        </DraggableWindow>,
        { container: parent.appendChild(document.createElement("div")) },
      );
      const h = handles(container);
      fireEvent.mouseDown(h.titleBar, { clientX: 0, clientY: 0 });
      fireEvent.mouseMove(document, { clientX: 5000, clientY: 5000 });
      fireEvent.mouseUp(document);
      fireEvent.mouseDown(h.right, { clientX: 0, clientY: 0 });
      fireEvent.mouseMove(document, { clientX: 10, clientY: 0 });
      fireEvent.mouseUp(document);
      expect(parseInt(win(container).style.left)).toBeLessThanOrEqual(1000);
    } finally {
      delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
    }
  });
});
