import {
  cleanup,
  createEvent,
  fireEvent,
  render,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WidgetLink } from "@/features/homepage/widgets/widget-link";

afterEach(cleanup);

const click = (link: Element, from: number, to: number) => {
  fireEvent.mouseDown(link, { clientX: from, clientY: 0 });
  const event = createEvent.click(link, { clientX: to, clientY: 0 });
  fireEvent(link, event);
  return event.defaultPrevented;
};

describe("widget link", () => {
  it("opens on a click and not after a drag", () => {
    const { container } = render(
      <WidgetLink url="https://example.com/" className="block">
        Site
      </WidgetLink>,
    );
    const link = container.querySelector("a")!;
    expect(link.rel).toBe("noopener noreferrer");
    expect(click(link, 10, 12)).toBe(false);
    expect(click(link, 10, 40)).toBe(true);
  });

  it("is plain content when it is off or has no address", () => {
    const { container } = render(
      <>
        <WidgetLink url="https://example.com/" off className="block">
          Off
        </WidgetLink>
        <WidgetLink className="block">None</WidgetLink>
      </>,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe("OffNone");
  });
});
