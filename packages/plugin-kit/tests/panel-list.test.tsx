import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { PanelList } from "@/components/list-kit";

it("uses the rendered rows to show the empty message", () => {
  const Rows = ({ show }: { show: boolean }) => (show ? <div>Row</div> : null);
  const list = (show: boolean) => (
    <PanelList empty="No rows">
      <Rows show={show} />
    </PanelList>
  );
  const { rerender } = render(list(false));
  const empty = screen.getByText("No rows");
  expect(empty.classList.contains("peer-empty:contents")).toBe(true);
  expect(empty.previousElementSibling?.matches(".peer:empty")).toBe(true);
  rerender(list(true));
  expect(empty.previousElementSibling?.matches(":empty")).toBe(false);
});
