import { describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { createElement, createRef, type ComponentType, type Ref } from "react";
import { decodeHostIconValue } from "@/plugin-host/frames/host-icons";

describe("plugin icons in the shell", () => {
  it("passes the ref through without a React warning", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const Icon = decodeHostIconValue({ $icon: "Power" }) as ComponentType<{
      ref?: Ref<SVGSVGElement>;
    }>;
    expect(typeof Icon).toBe("object");
    const ref = createRef<SVGSVGElement>();
    render(createElement(Icon, { ref }));
    await waitFor(() => expect(ref.current?.tagName).toBe("svg"));
    const forwardRefWarning = error.mock.calls.some((call) =>
      String(call[0]).includes("forwardRef render functions"),
    );
    expect(forwardRefWarning).toBe(false);
    error.mockRestore();
  });
});
