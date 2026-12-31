import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { EnvEditor } from "@/features/docker/stacks/EnvEditor";

afterEach(cleanup);

function open(start: string) {
  const seen = { value: start };
  function Harness() {
    const [value, setValue] = useState(start);
    seen.value = value;
    return <EnvEditor value={value} onChange={setValue} />;
  }
  render(<Harness />);
  return seen;
}
const values = () =>
  screen.getAllByPlaceholderText(
    "docker.stacks.variableValue",
  ) as HTMLInputElement[];
const names = () =>
  screen.getAllByPlaceholderText(
    "docker.stacks.variableName",
  ) as HTMLInputElement[];

describe("EnvEditor", () => {
  it("edits values in a table and keeps comments", () => {
    const seen = open("# note\nA=1\nB=2");
    expect(screen.getByText("# note")).toBeTruthy();
    fireEvent.change(values()[0], { target: { value: "9" } });
    fireEvent.change(names()[1], { target: { value: "C" } });
    expect(seen.value).toBe("# note\nA=9\nC=2\n");
    fireEvent.click(screen.getByText("docker.stacks.addVariable"));
    fireEvent.change(names()[2], { target: { value: "D" } });
    fireEvent.change(values()[2], { target: { value: "4" } });
    expect(seen.value).toBe("# note\nA=9\nC=2\nD=4\n");
  });

  it("hides values, and removing a row never shows another one", () => {
    open("A=1\nB=2\nC=3");
    expect(values().map((input) => input.type)).toEqual([
      "password",
      "password",
      "password",
    ]);
    fireEvent.click(screen.getAllByLabelText("docker.stacks.reveal")[1]);
    expect(values()[1].type).toBe("text");
    fireEvent.click(screen.getAllByLabelText("common.remove")[0]);
    expect(values().map((input) => [input.value, input.type])).toEqual([
      ["2", "text"],
      ["3", "password"],
    ]);
    fireEvent.click(screen.getAllByLabelText("common.remove")[0]);
    expect(values().map((input) => [input.value, input.type])).toEqual([
      ["3", "password"],
    ]);
  });

  it("edits the whole file as text", () => {
    const seen = open("");
    expect(screen.getByText("docker.stacks.noVariables")).toBeTruthy();
    fireEvent.click(screen.getByText("docker.stacks.envRaw"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "X=1" } });
    expect(seen.value).toBe("X=1");
    fireEvent.click(screen.getByText("docker.stacks.envTable"));
    expect(names()[0].value).toBe("X");
  });
});
