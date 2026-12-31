import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { LocalWalkResult } from "@/features/file-manager/local-types";

const mocks = vi.hoisted(() => ({
  walk: vi.fn(),
  list: vi.fn(),
  home: vi.fn(),
  existing: vi.fn(),
  ensureDirectory: vi.fn(),
  download: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  createFolder: vi.fn(async () => ({})),
  upload: vi.fn(async () => undefined),
}));

vi.mock("sonner", () => {
  const toast = {
    loading: vi.fn(() => "t"),
    dismiss: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    error: mocks.error,
    warning: mocks.warning,
  };
  return { toast };
});
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  useSettings: () => ({ values: {}, loaded: false, save: vi.fn() }),
}));
vi.mock("@/features/file-manager/lib/local-files", () => ({
  walkLocalPaths: mocks.walk,
  ensureLocalDirectory: mocks.ensureDirectory,
  getLocalHome: mocks.home,
  localPathsExist: mocks.existing,
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  createSSHFolder: mocks.createFolder,
  listSSHFiles: mocks.list,
}));
vi.mock("@/features/file-manager/api/local-transfer-api", () => ({
  cancelLocalTransfer: vi.fn(),
  createLocalTransferId: () => "id",
  downloadSessionFileToLocal: mocks.download,
  uploadLocalFileToSession: mocks.upload,
}));

import { useLocalTransfers } from "@/features/file-manager/hooks/useLocalTransfers";

const walked: LocalWalkResult = {
  files: [
    { localPath: "C:\\src\\dir\\a.txt", relativePath: "dir/a.txt", size: 4 },
  ],
  emptyDirs: [],
  totalBytes: 4,
};

function setup() {
  const onRemoteChanged = vi.fn();
  const onLocalChanged = vi.fn();
  const { result } = renderHook(() =>
    useLocalTransfers({
      sshSessionId: "s",
      hostId: 7,
      ensureSSHConnection: async () => undefined,
      onRemoteChanged,
      onLocalChanged,
    }),
  );
  return {
    upload: result.current.uploadLocalPaths,
    download: result.current.downloadRemoteItems,
    onLocalChanged,
    onRemoteChanged,
  };
}

describe("uploadLocalPaths resolveConflicts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.walk.mockResolvedValue(walked);
  });

  it("writes nothing when the conflict prompt is cancelled", async () => {
    const { upload, onRemoteChanged } = setup();
    await upload(["C:\\src\\dir"], "/remote", async () => null);
    expect(mocks.createFolder).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(onRemoteChanged).not.toHaveBeenCalled();
  });

  it("writes nothing when every item is skipped", async () => {
    const { upload } = setup();
    await upload(["C:\\src\\dir"], "/remote", async () => ({
      files: [],
      emptyDirs: [],
    }));
    expect(mocks.createFolder).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("remaps keep-both paths and forwards overwrite=false with the upload root", async () => {
    const { upload } = setup();
    await upload(["C:\\src\\dir"], "/remote", async (batch) => ({
      files: batch.files.map((f) => ({
        ...f,
        relativePath: f.relativePath.replace(/^dir/, "dir (1)"),
        overwrite: false,
      })),
      emptyDirs: [],
    }));
    expect(mocks.createFolder).toHaveBeenCalledWith(
      "s",
      "/remote",
      "dir (1)",
      7,
      undefined,
      "/remote",
    );
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteDir: "/remote/dir (1)",
        localPath: "C:\\src\\dir\\a.txt",
        fileName: "a.txt",
        overwrite: false,
        uploadRoot: "/remote",
        transfer: expect.any(String),
      }),
    );
  });

  it("keeps the legacy overwrite behaviour when no resolver is given", async () => {
    const { upload } = setup();
    await upload(["C:\\src\\dir"], "/remote");
    const [call] = mocks.upload.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(call).not.toHaveProperty("overwrite");
    expect(call).not.toHaveProperty("uploadRoot");
    expect(mocks.createFolder).toHaveBeenCalledWith(
      "s",
      "/remote",
      "dir",
      7,
      undefined,
      undefined,
    );
  });
});

describe("downloadRemoteItems", () => {
  const file = {
    type: "file" as const,
    name: "report",
    path: "/src/report",
    size: 8,
  };
  const folder = { type: "directory" as const, name: "src", path: "/src" };
  const localDir = "/home/alice/download";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.home.mockResolvedValue({ separator: "/" });
    mocks.existing.mockResolvedValue([]);
    mocks.download.mockImplementation(async ({ onProgress }) =>
      onProgress({ transferred: 8 }),
    );
  });

  it("copies a directory tree, including empty directories and links", async () => {
    mocks.list
      .mockResolvedValueOnce({
        files: [
          file,
          { type: "directory", name: "empty", path: "/src/empty" },
          { type: "link", name: "latest", path: "/src/latest" },
        ],
      })
      .mockResolvedValueOnce({ files: [] });
    const { download, onLocalChanged } = setup();
    await download([folder], localDir);
    expect(mocks.list).toHaveBeenCalledWith("s", "/src/empty", { force: true });
    expect(mocks.ensureDirectory).toHaveBeenCalledWith(
      localDir + "/src/empty",
      localDir,
    );
    expect(mocks.download).toHaveBeenCalledTimes(2);
    expect(mocks.download).toHaveBeenCalledWith(
      expect.objectContaining({
        remotePath: "/src/report",
        destPath: localDir + "/src/report",
        expectedSize: 8,
        rootPath: localDir,
        overwrite: false,
      }),
    );
    expect(onLocalChanged).toHaveBeenCalledWith(localDir);
  });

  it("copies what a link to a folder points at", async () => {
    mocks.list.mockResolvedValueOnce({
      files: [{ ...file, path: "/current/report" }],
    });
    const { download } = setup();
    await download(
      [
        {
          type: "link",
          linkTargetType: "directory",
          name: "current",
          path: "/current",
        },
      ],
      localDir,
    );
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        remotePath: "/current/report",
        destPath: localDir + "/current/report",
      }),
    );
  });

  it.each(["replace", "skip", "dismiss", "timeout"])(
    "honors the %s choice for existing files",
    async (choice) => {
      mocks.existing.mockResolvedValue([localDir + "/report"]);
      mocks.warning.mockImplementationOnce((_title, options) => {
        if (choice === "replace") options.action.onClick();
        if (choice === "skip") options.cancel.onClick();
        if (choice === "dismiss") options.onDismiss();
        if (choice === "timeout") options.onAutoClose();
      });
      const { download, onLocalChanged } = setup();
      await download([file], localDir);
      if (choice === "replace") {
        expect(mocks.download).toHaveBeenCalledWith(
          expect.objectContaining({
            overwrite: true,
            destPath: localDir + "/report",
          }),
        );
      } else {
        expect(mocks.download).not.toHaveBeenCalled();
      }
      expect(onLocalChanged).toHaveBeenCalledWith(localDir);
    },
  );

  it.each(["home", "list", "existing"])(
    "reports a %s failure before starting the copy",
    async (step) => {
      mocks.list.mockResolvedValue({ files: [file] });
      const calls = {
        home: mocks.home,
        list: mocks.list,
        existing: mocks.existing,
      };
      calls[step as keyof typeof calls].mockRejectedValueOnce(
        new Error("Disk unavailable"),
      );
      await setup().download([folder], localDir);
      expect(mocks.download).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenCalledWith(
        "fileManager.localDownloadFailed",
        { description: "Disk unavailable" },
      );
    },
  );
});
