import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ActionBandForm } from "@/components/action-band";
import { Table } from "@/components/table";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

function band(over: Partial<Parameters<typeof ActionBandForm>[0]> = {}) {
  const props = {
    label: "Move to folder",
    value: "web",
    onChange: vi.fn(),
    onSave: vi.fn(),
    onCancel: vi.fn(),
    canSave: true,
    suggestions: ["web", "db"],
    ...over,
  };
  render(<ActionBandForm {...props} />);
  return props;
}

describe("ActionBandForm", () => {
  it("focuses the field and offers the suggestions", () => {
    band();
    const input = screen.getByLabelText("Move to folder");
    expect(document.activeElement).toBe(input);
    const options = document.querySelectorAll("datalist option");
    expect([...options].map((o) => o.getAttribute("value"))).toEqual([
      "web",
      "db",
    ]);
  });

  it("saves on Enter and cancels on Escape", () => {
    const props = band();
    const input = screen.getByLabelText("Move to folder");
    fireEvent.submit(input.closest("form")!);
    expect(props.onSave).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("does not save when it cannot or is busy", () => {
    const props = band({ canSave: false });
    fireEvent.submit(screen.getByLabelText("Move to folder").closest("form")!);
    cleanup();
    const busy = band({ busy: true });
    fireEvent.submit(screen.getByLabelText("Move to folder").closest("form")!);
    expect(props.onSave).not.toHaveBeenCalled();
    expect(busy.onSave).not.toHaveBeenCalled();
  });
});

describe("Table tall rows", () => {
  it("draws touch height rows when tall", () => {
    const keyOf = (value: string) => value;
    const columns = [{ id: "name", header: "Name", cell: keyOf }];
    const { container, rerender } = render(
      <Table columns={columns} rows={["a"]} rowKey={keyOf} label="Hosts" />,
    );
    const row = () => container.querySelector("tbody tr");
    expect(row()!.className).toContain("h-row");
    rerender(
      <Table
        columns={columns}
        rows={["a"]}
        rowKey={keyOf}
        label="Hosts"
        tall
      />,
    );
    expect(row()!.className).toContain("h-touch");
    expect(row()!.className).not.toContain("h-row");
  });
});
