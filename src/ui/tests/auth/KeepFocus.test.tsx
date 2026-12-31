import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { KeepFocus } from "@/auth/KeepFocus";

afterEach(cleanup);

const form = (busy: boolean) => (
  <KeepFocus busy={busy}>
    <input aria-label="Password" defaultValue="wrong" disabled={busy} />
    <button>Other</button>
  </KeepFocus>
);

it("goes back to the field after a failed try", () => {
  const { rerender } = render(form(false));
  const field = screen.getByLabelText<HTMLInputElement>("Password");
  field.focus();
  rerender(form(true));
  field.blur();
  rerender(form(false));
  expect(document.activeElement).toBe(field);
  expect(field.selectionEnd).toBe(5);
});

it("leaves the focus alone when it is somewhere else", () => {
  const { rerender } = render(form(false));
  screen.getByLabelText("Password").focus();
  rerender(form(true));
  screen.getByText("Other").focus();
  rerender(form(false));
  expect(document.activeElement).toBe(screen.getByText("Other"));
});
