import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FormRow } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context";

afterEach(cleanup);

describe("FormRow", () => {
  it("names its one control with the label", () => {
    render(
      <FormRow label="Display name">
        <input />
      </FormRow>,
    );
    expect(screen.getByLabelText("Display name").tagName).toBe("INPUT");
  });

  it("keeps an id the control already has", () => {
    render(
      <FormRow label="Port" htmlFor="port">
        <input id="port" />
      </FormRow>,
    );
    expect(screen.getByLabelText("Port").id).toBe("port");
  });

  it("leaves several controls alone", () => {
    const { container } = render(
      <FormRow label="Range">
        <>
          <input />
          <input />
        </>
      </FormRow>,
    );
    expect(container.querySelector("label")?.getAttribute("for")).toBeNull();
    expect(container.querySelectorAll("input[id]")).toHaveLength(0);
  });
});

describe("FormRow in a short form", () => {
  it("puts the label above the field with no label column", () => {
    const { container } = render(
      <FormStackContext.Provider value>
        <FormRow label="Name">
          <input />
        </FormRow>
      </FormStackContext.Provider>,
    );
    expect(container.innerHTML).not.toContain("w-form-label");
    expect(container.innerHTML).not.toContain("@md:flex-row");
  });
});
