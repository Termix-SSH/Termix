import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { expect, it, vi } from "vitest";
import type { DockerContainer } from "@/features/docker/types";

const m = vi.hoisted(() => ({
  checkUpdates: vi.fn(async () => ({ images: {} })),
  updateContainer: vi.fn(
    async (_session: string, _id: string, _recreate?: boolean) => ({
      recreated: true,
    }),
  ),
  resolve: undefined as (() => void) | undefined,
  updated: vi.fn(),
  confirm: vi.fn(async (_options: unknown) => true),
  t: (key: string) => key,
}));
vi.mock("@/app-api", () => ({ useTranslation: () => ({ t: m.t }) }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/features/docker/docker-api", () => ({ useDockerApi: () => m }));

import { useUpdateChecker } from "@/features/docker/use-updates";

it("updates every selected container in order, without issuing duplicate requests", async () => {
  m.updateContainer.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      m.resolve = resolve;
    });
    return { recreated: true };
  });
  const containers = [
    { id: "a", name: "a", image: "one" },
    { id: "b", name: "b", image: "two" },
  ] as DockerContainer[];
  const { result } = renderHook(() =>
    useUpdateChecker("session", false, m.updated),
  );
  act(() => result.current.value.updateAll(containers));
  await waitFor(() => expect(m.updateContainer).toHaveBeenCalledTimes(1));
  expect(result.current.value.updating).toEqual(new Set(["a", "b"]));
  act(() => result.current.value.update(containers[0]));
  expect(m.updateContainer).toHaveBeenCalledTimes(1);
  await act(async () => {
    m.resolve?.();
  });
  await waitFor(() =>
    expect(m.updateContainer).toHaveBeenCalledWith("session", "b", true),
  );
  expect(result.current.value.updating.size).toBe(0);
  expect(m.updated).toHaveBeenCalledTimes(1);
  expect(m.confirm).toHaveBeenCalledTimes(1);
});

it("changes nothing when the update is not confirmed", async () => {
  m.updateContainer.mockClear();
  m.confirm.mockResolvedValueOnce(false);
  const { result } = renderHook(() =>
    useUpdateChecker("session", false, m.updated),
  );
  await act(async () => {
    result.current.value.update({
      id: "a",
      name: "/a",
      image: "one",
    } as DockerContainer);
  });
  expect(m.updateContainer).not.toHaveBeenCalled();
});

it.each([
  [{ a: { status: "current" } }, "success", "docker.updates.none"],
  [
    { a: { status: "unknown", reason: "registry" } },
    "warning",
    "docker.updates.unchecked",
  ],
  [
    { a: { status: "unknown", reason: "skopeo" } },
    "error",
    "docker.updates.needsSkopeo",
  ],
] as const)(
  "never calls images current that were not checked",
  async (...row) => {
    const [images, kind, message] = row;
    vi.mocked(toast[kind]).mockClear();
    m.checkUpdates.mockResolvedValueOnce({ images });
    const { result } = renderHook(() =>
      useUpdateChecker("session", false, m.updated),
    );
    await act(async () => result.current.value.check(true));
    expect(vi.mocked(toast[kind]).mock.calls.map((call) => call[0])).toEqual([
      message,
    ]);
  },
);
