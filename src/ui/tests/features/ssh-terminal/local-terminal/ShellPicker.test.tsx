import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/select", () => ({
  Select: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange: (value: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      aria-label="shell"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

import { TooltipProvider } from "@/components/tooltip";
import { ShellPicker } from "@/features/ssh-terminal/local-terminal/ShellPicker";

const shells = [
  { id: "default", name: "bash", custom: false },
  { id: "user:1", name: "Nu", custom: true },
];

function bridge() {
  const localShells = {
    add: vi.fn(),
    remove: vi.fn(async () => {}),
  };
  Object.defineProperty(window, "electronAPI", {
    configurable: true,
    value: { isElectron: true, localShells },
  });
  return localShells;
}

function show(value: string, onChange = vi.fn()) {
  render(
    <TooltipProvider>
      <ShellPicker shells={shells} value={value} onChange={onChange} />
    </TooltipProvider>,
  );
  return onChange;
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "electronAPI");
});

describe("shell picker", () => {
  it("shows the default when the saved shell is gone", () => {
    bridge();
    show("user:gone");
    expect(screen.getByLabelText<HTMLSelectElement>("shell").value).toBe(
      "default",
    );
    expect(screen.queryByLabelText("terminal.removeShell")).toBeNull();
  });

  it("removes an added shell and goes back to the default", async () => {
    const localShells = bridge();
    const onChange = show("user:1");
    fireEvent.click(screen.getByLabelText("terminal.removeShell"));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("default"));
    expect(localShells.remove).toHaveBeenCalledWith("user:1");
  });

  it("adds a shell through the app and picks it", async () => {
    const localShells = bridge();
    localShells.add
      .mockResolvedValueOnce({ reason: "folder" })
      .mockResolvedValueOnce({ reason: "cancelled" })
      .mockResolvedValueOnce({ id: "user:2" });
    const onChange = show("default");
    fireEvent.click(screen.getByLabelText("terminal.addShell"));
    const choose = await screen.findByText("terminal.chooseProgram");
    fireEvent.change(screen.getByPlaceholderText("--login -i"), {
      target: { value: "-l" },
    });
    fireEvent.click(choose);
    expect(
      await screen.findByText("terminal.shellFolderMissing"),
    ).toBeDefined();
    expect(localShells.add).toHaveBeenCalledWith({
      name: "",
      args: "-l",
      cwd: "",
    });
    await waitFor(() => expect(choose.closest("button")?.disabled).toBe(false));
    fireEvent.click(choose);
    await waitFor(() => expect(localShells.add).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(choose.closest("button")?.disabled).toBe(false));
    fireEvent.click(choose);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("user:2"));
    expect(screen.queryByText("terminal.chooseProgram")).toBeNull();
  });

  it("offers no adding outside the desktop app", () => {
    show("default");
    expect(screen.queryByLabelText("terminal.addShell")).toBeNull();
  });
});
