import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CarefulMark } from "@/components/careful-mark";
import {
  askCareful,
  CarefulHostContext,
  useCarefulConfirm,
  withCareful,
} from "@/components/surface/careful-confirm";
import { ScopeContext } from "@/components/surface/surface-hooks";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { carefulNames, setCarefulHosts } from "@/lib/careful-hosts";
import "@/i18n/i18n";

const HOSTS = [
  { id: 1, name: "prod", careful: true },
  { id: 2, name: "test", careful: false },
  { id: 3, name: "", ip: "10.0.0.3", careful: true },
];

beforeEach(() => setCarefulHosts(HOSTS));
afterEach(() => {
  cleanup();
  setCarefulHosts([]);
});

describe("the marked hosts", () => {
  it("names each marked host once, by address when it has no name", () => {
    expect(carefulNames([1, "1", 2, 3, null, undefined])).toEqual([
      "prod",
      "10.0.0.3",
    ]);
  });

  it("shows an icon and a word, and follows the host", () => {
    const { container } = render(<CarefulMark host={{ id: "1" }} />);
    expect(screen.getByText("Careful")).toBeTruthy();
    expect(container.querySelector("svg")).toBeTruthy();
    act(() => setCarefulHosts([]));
    expect(screen.queryByText("Careful")).toBeNull();
  });
});

describe("the question", () => {
  const question = { title: "Stop web?" };

  it("does not ask for a normal host", async () => {
    const ask = vi.fn(async () => false);
    expect(await askCareful(ask, [2], question)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks once and names every marked host among many", async () => {
    const ask = vi.fn(async (_question: { warning?: string }) => false);
    expect(await askCareful(ask, [1, 2, 3], question)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].warning).toContain("prod, 10.0.0.3");
  });

  it("leaves a question that already asks alone on a normal host", async () => {
    const ask = vi.fn(async () => true);
    await askCareful(ask, [2], question, true);
    expect(ask).toHaveBeenCalledWith(question);
    expect(withCareful([1], question)).toMatchObject({
      title: "Stop web?",
      warning: expect.stringContaining("prod"),
    });
  });

  it("takes the host of the screen around it", async () => {
    const confirm = vi.fn(async (_options: { warning?: string }) => true);
    let hook: ReturnType<typeof useCarefulConfirm> | undefined;
    const Part = () => {
      hook = useCarefulConfirm();
      return null;
    };
    render(
      <ScopeContext.Provider value={{ confirm } as never}>
        <CarefulHostContext.Provider value={1}>
          <Part />
        </CarefulHostContext.Provider>
      </ScopeContext.Provider>,
    );
    await hook!.askFirst(question);
    await hook!.confirm(question);
    expect(confirm).toHaveBeenCalledTimes(2);
    for (const [options] of confirm.mock.calls)
      expect(options.warning).toContain("prod");
  });

  it("draws the line in the dialog", async () => {
    let hook: ReturnType<typeof useCarefulConfirm> | undefined;
    const Part = () => {
      hook = useCarefulConfirm(1);
      return null;
    };
    render(
      <SurfaceScope kind="tab">
        <Part />
      </SurfaceScope>,
    );
    let answer: Promise<boolean> | undefined;
    act(() => {
      answer = hook!.askFirst({ ...question, confirmLabel: "Stop" });
    });
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "prod is marked",
    );
    act(() => screen.getByRole("button", { name: /^Stop/ }).click());
    expect(await answer).toBe(true);
  });
});
