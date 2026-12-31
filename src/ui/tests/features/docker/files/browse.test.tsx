import { beforeEach, expect, it, vi } from "vitest";
import { act, render, renderHook, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({
  files: undefined as (() => React.ReactNode) | undefined,
  listImages: vi.fn(),
  resourceAction: vi.fn(async () => {}),
  confirm: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
  usePluginComponent: () => h.files,
}));
vi.mock("@/features/docker/docker-api", () => ({ useDockerApi: () => h }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => h.confirm,
}));
vi.mock("sonner", () => ({ toast: { error: h.error } }));

import { ContainerFilesView } from "@/features/docker/files/ContainerFilesView";
import { useBrowse } from "@/features/docker/files/use-browse";

const volume = { kind: "volume", name: "data" } as const;
const browse = (session: string | null = "s1", available = true) =>
  renderHook(({ id }) => useBrowse(id, available), {
    initialProps: { id: session },
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.files = () => <p>the files</p>;
  h.listImages.mockResolvedValue([{ repository: "nginx", tag: "latest" }]);
});

it("offers nothing while Files is off or the host can't be browsed", () => {
  expect(browse("s1", false).result.current.browse).toBeUndefined();
  h.files = undefined;
  expect(browse().result.current.browse).toBeUndefined();
  render(
    <ContainerFilesView
      dockerSessionId="s1"
      kind="volume"
      target="data"
      name="data"
    />,
  );
  expect(screen.getByText("docker.files.off")).toBeTruthy();
});

it("opens a volume with an image that is there, and closes with the session", async () => {
  const { result, rerender } = browse();
  await act(() => result.current.browse!(volume));
  expect(result.current.browsed).toEqual(volume);
  expect(h.confirm).not.toHaveBeenCalled();
  rerender({ id: "s2" });
  expect(result.current.browsed).toBeNull();
});

it("asks before it pulls an image to read a volume", async () => {
  h.listImages.mockResolvedValue([{ repository: "<none>", tag: "<none>" }]);
  const { result } = browse();
  h.confirm.mockResolvedValueOnce(false);
  await act(() => result.current.browse!(volume));
  expect(h.resourceAction).not.toHaveBeenCalled();
  expect(result.current.browsed).toBeNull();
  h.confirm.mockResolvedValueOnce(true);
  await act(() => result.current.browse!(volume));
  expect(h.resourceAction).toHaveBeenCalledWith("s1", "pull-image", {
    image: "busybox:latest",
  });
  expect(result.current.browsed).toEqual(volume);
});

it("stays closed when the host fails", async () => {
  h.listImages.mockRejectedValue(new Error("host is gone"));
  const { result } = browse();
  await act(() => result.current.browse!(volume));
  expect(h.error).toHaveBeenCalledWith("host is gone");
  expect(result.current.browsed).toBeNull();
});
