import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormPage } from "@/components/form-page";

afterEach(() => cleanup());

describe("FormPage", () => {
  it("puts the title, buttons, status and end in the action row", () => {
    render(
      <FormPage
        title="Add host"
        actions={<button>Save</button>}
        status={<span>Fix 1 problem</span>}
        end={<button>Cancel</button>}
      >
        <input aria-label="field" />
      </FormPage>,
    );
    const row = screen.getByRole("toolbar");
    expect(row.textContent).toBe("Add hostSaveFix 1 problemCancel");
    expect(row.contains(screen.getByLabelText("field"))).toBe(false);
  });

  it("cancels on Escape only as a sub page", () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <FormPage onCancel={onCancel}>
        <input aria-label="field" />
      </FormPage>,
    );
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
    rerender(
      <FormPage onCancel={onCancel} subPage>
        <input aria-label="field" />
      </FormPage>,
    );
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
