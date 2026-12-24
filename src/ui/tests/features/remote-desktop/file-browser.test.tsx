import { act, fireEvent, render, screen } from "@testing-library/react";
import type Guacamole from "guacamole-common-js";
import { expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ listDirectory: vi.fn() }));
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
