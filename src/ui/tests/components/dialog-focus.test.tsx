import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { Dialog, DialogContent, DialogTitle } from "@/components/dialog";

afterEach(cleanup);

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>title</DialogTitle>
          <input aria-label="name" autoFocus />
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("a dialog opened from state", () => {
  it("hands focus back to what was focused before it", async () => {
    render(<Opener />);
    const button = screen.getByRole("button", { name: "open" });
    button.focus();
    fireEvent.click(button);
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
  });
});
