import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { BoundedNumberInput } from "@/features/homepage/dialogs/BoundedNumberInput";

afterEach(cleanup);

function Form({ saved }: { saved: (value: number | undefined) => void }) {
  const [value, setValue] = useState<number | undefined>(60);
  return (
    <BoundedNumberInput
      aria-label="seconds"
      min={10}
      max={3600}
      value={value}
      onChange={(next) => {
        setValue(next ?? 30);
        saved(next);
      }}
    />
  );
}

const field = () => screen.getByLabelText("seconds") as HTMLInputElement;
const type = (value: string) =>
  fireEvent.change(field(), { target: { value } });

describe("a number field with limits", () => {
  it("lets a number be typed digit by digit", () => {
    const saved = vi.fn();
    render(<Form saved={saved} />);
    type("");
    expect(field().value).toBe("");
    type("3");
    expect(field().value).toBe("3");
    expect(saved).toHaveBeenLastCalledWith(10);
    type("30");
    expect(field().value).toBe("30");
    expect(saved).toHaveBeenLastCalledWith(30);
  });

  it("shows the saved number on leaving the field", () => {
    const saved = vi.fn();
    render(<Form saved={saved} />);
    type("9999");
    fireEvent.blur(field());
    expect(field().value).toBe("3600");
  });
});
