import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Table } from "@/components/table";

const seen = vi.hoisted(() => ({ estimate: null as null | (() => number) }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: { estimateSize: () => number }) => {
    seen.estimate = options.estimateSize;
    return {
      getVirtualItems: () => [],
      getTotalSize: () => 0,
      measureElement: () => {},
    };
  },
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

it("reads the row height once per draw, not once per row", () => {
  const rows = Array.from({ length: 500 }, (_, i) => `host-${i}`);
  const keyOf = (value: string) => value;
  const columns = [{ id: "name", header: "Name", cell: keyOf }];
  const props = { columns, rowKey: keyOf, label: "Hosts" };
  const { rerender } = render(<Table {...props} rows={rows} />);
  rerender(<Table {...props} rows={[...rows]} />);
  const read = vi.spyOn(window, "getComputedStyle");
  for (let i = 0; i < rows.length; i++) seen.estimate!();
  expect(read).not.toHaveBeenCalled();
  read.mockRestore();
});
