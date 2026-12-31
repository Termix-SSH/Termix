import { render } from "@testing-library/react";
import { useRef } from "react";
import { expect, it } from "vitest";
import { useInertOutside } from "@/lib/use-inert-outside";

function Box({ active }: { active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useInertOutside(ref, active);
  return (
    <div>
      <main id="page" />
      <section data-sonner-toaster id="toasts" />
      <p id="off" inert />
      <div ref={ref} id="box" />
    </div>
  );
}
const inert = (id: string) =>
  document.getElementById(id)!.hasAttribute("inert");

it("shuts off the page behind a box and gives it back", () => {
  const { rerender } = render(<Box active />);
  expect(inert("page")).toBe(true);
  expect(inert("box")).toBe(false);
  expect(inert("toasts")).toBe(false);
  rerender(<Box active={false} />);
  expect(inert("page")).toBe(false);
  // It was off before the box came.
  expect(inert("off")).toBe(true);
});
