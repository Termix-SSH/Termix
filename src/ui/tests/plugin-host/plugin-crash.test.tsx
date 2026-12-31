import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import "@/features";
import { withPluginScope } from "@/plugin-host/scope";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) =>
      options?.name ? `${key}:${options.name}` : key,
  }),
}));

let failing = true;

function CrashAtStart(): never {
  throw new Error("boom at start");
}

function CrashLater() {
  const [broken, setBroken] = useState(false);
  if (broken && failing) throw new Error("boom later");
  return (
    <button type="button" onClick={() => setBroken(true)}>
      break
    </button>
  );
}

function RenderLoop() {
  const [count, setCount] = useState(0);
  setCount(count + 1);
  return <span>{count}</span>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <span>shell still here</span>
      {children}
    </div>
  );
}

describe("a plugin component that fails", () => {
  beforeEach(() => {
    failing = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows a calm line instead of the part that crashed at start", () => {
    const Scoped = withPluginScope("fixture", CrashAtStart);
    render(
      <Shell>
        <Scoped />
      </Shell>,
    );
    const notice = screen.getByTestId("plugin-crash");
    expect(notice.dataset.plugin).toBe("fixture");
    expect(notice.textContent).toContain("plugins.runtime.crashed:fixture");
    expect(screen.getByText("shell still here")).toBeTruthy();
  });

  it("does not name a built-in feature", () => {
    const Scoped = withPluginScope("classic-layout", CrashAtStart);
    render(<Scoped />);
    const notice = screen.getByTestId("plugin-crash");
    expect(notice.textContent).toContain("plugins.runtime.crashedBuiltIn");
    expect(notice.textContent).not.toContain("classic-layout");
  });

  it("keeps the shell when it crashes later, and Reload brings it back", () => {
    const Scoped = withPluginScope("fixture", CrashLater);
    render(
      <Shell>
        <Scoped />
      </Shell>,
    );
    fireEvent.click(screen.getByText("break"));
    expect(screen.getByTestId("plugin-crash")).toBeTruthy();
    expect(screen.getByText("shell still here")).toBeTruthy();

    failing = false;
    fireEvent.click(screen.getByText("plugins.runtime.retry"));
    expect(screen.queryByTestId("plugin-crash")).toBeNull();
    expect(screen.getByText("break")).toBeTruthy();
  });

  it("stops a component stuck in an endless render loop", () => {
    const Scoped = withPluginScope("fixture", RenderLoop);
    render(
      <Shell>
        <Scoped />
      </Shell>,
    );
    expect(screen.getByTestId("plugin-crash")).toBeTruthy();
    expect(screen.getByText("shell still here")).toBeTruthy();
  });
});
