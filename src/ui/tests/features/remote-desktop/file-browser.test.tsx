import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type Guacamole from "guacamole-common-js";
import { afterEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({
  listDirectory: vi.fn(),
  uploadFile: vi.fn(),
  downloadFile: vi.fn(),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: translate }),
}));
const translate = (key: string) => key;
vi.mock(
  "@/features/remote-desktop/guacamole-filesystem.ts",
  async (importOriginal) => ({ ...(await importOriginal<object>()), ...files }),
);

import { GuacamoleFileBrowser } from "@/features/remote-desktop/GuacamoleFileBrowser";

const entry = (path: string, isDirectory = false) => ({
  path,
  name: path.split("/").pop(),
  isDirectory,
});

const browser = () =>
  render(
    <GuacamoleFileBrowser
      filesystem={{} as Guacamole.Object}
      allowUpload
      allowDownload
      pendingUploads={[]}
      onPendingUploadsHandled={() => {}}
      onClose={() => {}}
    />,
  );

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("lists the folder now open when an upload ends elsewhere", async () => {
  let finish: () => void = () => {};
  files.listDirectory.mockImplementation(async (_fs, path: string) =>
    path === "/" ? [entry("/docs", true)] : [entry("/docs/inner.txt")],
  );
  files.uploadFile.mockReturnValue(new Promise<void>((r) => (finish = r)));
  const { container } = browser();
  await screen.findByText("docs");
  fireEvent.change(container.querySelector("input[type=file]")!, {
    target: { files: [new File(["x"], "a.txt")] },
  });
  fireEvent.click(screen.getByText("docs"));
  await screen.findByText("inner.txt");
  await act(async () => finish());
  expect(files.listDirectory).toHaveBeenLastCalledWith(
    expect.anything(),
    "/docs",
  );
  expect(screen.getByText("inner.txt")).toBeTruthy();
});

it("says it is downloading, not uploading", async () => {
  files.listDirectory.mockResolvedValue([entry("/big.iso")]);
  files.downloadFile.mockReturnValue(new Promise(() => {}));
  browser();
  await screen.findByText("big.iso");
  fireEvent.click(
    screen.getByRole("button", { name: "remoteDesktop.files.download" }),
  );
  expect(screen.getByText("remoteDesktop.files.downloading")).toBeTruthy();
  expect(screen.queryByText("remoteDesktop.files.uploading")).toBeNull();
});

it("shows the open folder when an older one answers late", async () => {
  let slow: (list: unknown[]) => void = () => {};
  files.listDirectory
    .mockResolvedValueOnce([entry("/docs", true)])
    .mockReturnValueOnce(new Promise((resolve) => (slow = resolve)))
    .mockResolvedValue([entry("/root.txt")]);
  render(
    <GuacamoleFileBrowser
      filesystem={{} as Guacamole.Object}
      allowUpload
      allowDownload
      pendingUploads={[]}
      onPendingUploadsHandled={() => {}}
      onClose={() => {}}
    />,
  );
  fireEvent.click(await screen.findByText("docs"));
  fireEvent.click(
    screen.getByRole("button", { name: "remoteDesktop.files.parent" }),
  );
  await screen.findByText("root.txt");
  await act(async () => slow([entry("/docs/inner.txt")]));
  expect(screen.getByText("root.txt")).toBeTruthy();
  expect(screen.queryByText("inner.txt")).toBeNull();
});
