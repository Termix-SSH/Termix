import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PanePrompt, SurfaceScope } from "@/components/surface/surface-scope";

afterEach(cleanup);

function Page({ open, onCancel }: { open: boolean; onCancel?: () => void }) {
  return (
    <>
      <input aria-label="elsewhere" />
      <SurfaceScope kind="tab">
        <button type="button">page</button>
        <PanePrompt
          open={open}
          title="Trust it?"
          onCancel={onCancel}
          actions={
            <>
              <button type="button">No</button>
              <button type="button">Yes</button>
            </>
          }
        />
      </SurfaceScope>
    </>
  );
}

it("takes the focus itself, keeps Tab inside and hands the focus back", () => {
  const { rerender } = render(<Page open={false} />);
  screen.getByText("page").focus();
  rerender(<Page open />);
  const box = screen.getByRole("dialog", { name: "Trust it?" });
  expect(document.activeElement).toBe(box);
  fireEvent.keyDown(box, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(screen.getByText("Yes"));
  fireEvent.keyDown(document.activeElement!, { key: "Tab" });
  expect(document.activeElement).toBe(screen.getByText("No"));
  rerender(<Page open={false} />);
  expect(document.activeElement).toBe(screen.getByText("page"));
});

it("leaves someone typing elsewhere alone", () => {
  const { rerender } = render(<Page open={false} />);
  screen.getByLabelText("elsewhere").focus();
  rerender(<Page open />);
  expect(document.activeElement).toBe(screen.getByLabelText("elsewhere"));
});

it("closes on Escape when it can be cancelled", () => {
  const cancel = vi.fn();
  render(<Page open onCancel={cancel} />);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(cancel).toHaveBeenCalledOnce();
});
