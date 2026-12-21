import { Suspense, use } from "react";
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { viewFor, warmPlace } from "@/settings/place-views";

const load = vi.hoisted(() => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
});

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return { ...react, use: vi.fn(react.use) };
});

vi.mock("@/settings/you/LookPlace", async () => {
  await load.promise;
  return { default: () => <div>Look settings</div> };
});

it("opens a cold settings place when its module finishes loading", async () => {
  const View = viewFor("look")!;
  const errors = vi.spyOn(console, "error");

  try {
    await act(async () => {
      render(
        <Suspense fallback={<div>Loading</div>}>
          <View />
        </Suspense>,
      );
    });
    expect(screen.getByText("Loading")).toBeTruthy();

    const module = warmPlace("look");
    vi.mocked(use).mockClear();

    await act(async () => {
      load.resolve();
      await module;
    });

    expect(screen.getByText("Look settings")).toBeTruthy();
    expect(use).toHaveBeenCalledWith(module);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
  }
});
