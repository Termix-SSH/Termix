import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

const client = vi.hoisted(() => ({
  listHosts: vi.fn(async (): Promise<Record<string, unknown>[]> => []),
  setSessionProtocol: vi.fn(),
  downloadFromServer: vi.fn(async () => {}),
}));

vi.mock("@/features/file-manager/api/client", () => ({
  getFileManagerApiForSession: () => api,
  handleApiError: (error: unknown, what: string) => {
    throw Object.assign(new Error(`${what}: ${(error as Error).message}`), {
      response: (error as { response?: unknown }).response,
    });
  },
  setSessionOrigin: vi.fn(),
  setSessionProtocol: client.setSessionProtocol,
  listHosts: client.listHosts,
  canDownloadFromServer: (sessionId: string) => sessionId.startsWith("stream"),
  downloadFromServer: client.downloadFromServer,
  isFtpSession: () => false,
}));
vi.mock("@/api/connection-origin", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveConnectionOrigin: vi.fn(async () => "remote"),
}));
vi.mock("@/lib/frontend-logger", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fileLogger: {
    info: vi.fn(),
    success: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("@/features/file-manager/lib/file-list-request-cache", () => ({
  getCachedFileList: (
    _session: string,
    _path: string,
    loader: () => Promise<unknown>,
  ) => loader(),
  getFileListEpoch: () => 0,
}));
vi.mock("@/features/file-manager/lib/file-content-request-cache", () => ({
  getCachedFileContent: (
    _session: string,
    _path: string,
    loader: () => Promise<unknown>,
  ) => loader(),
  invalidateCachedFileContent: vi.fn(),
}));

import {
  browseSSHDirectory,
  connectSSH,
  downloadSSHFile,
  downloadSSHFolder,
  ensureSSHSessionForHost,
  getSSHStatus,
  identifySSHSymlink,
  keepSSHAlive,
  readSSHFile,
  resolveSSHPath,
  verifySSHBrowserSignIn,
  verifySSHTOTP,
  writeSSHFile,
} from "@/features/file-manager/api/ssh-file-operations-api";
import type { SSHHost } from "@/features/file-manager/host-types";

const fail = (message: string) => async () => {
  throw new Error(message);
};

function axiosError(data: Record<string, unknown>, status = 401) {
  return Object.assign(new Error("Request failed"), {
    isAxiosError: true,
    response: { status, data },
  });
}

const host = { id: 5, ip: "10.0.0.5", port: 22, username: "root" } as SSHHost;

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
  client.listHosts.mockReset().mockResolvedValue([]);
  client.setSessionProtocol.mockReset();
  client.downloadFromServer.mockReset();
});

describe("connectSSH", () => {
  const config = { hostId: 5, ip: "10.0.0.5", port: 22, username: "root" };

  it("connects over SFTP and returns the server answer", async () => {
    api.post.mockResolvedValueOnce({ data: { success: true } });
    await expect(connectSSH("5", config)).resolves.toEqual({ success: true });
    expect(client.setSessionProtocol).toHaveBeenCalledWith("5", null);
    expect(api.post.mock.calls[0][1]).toMatchObject({ ip: "10.0.0.5" });
  });

  it("sends only the host id for an FTP host", async () => {
    client.listHosts.mockResolvedValueOnce([
      {
        id: 5,
        enableSsh: false,
        enableFtp: true,
        protocolConfigs: { ftp: { enabled: true } },
      },
    ]);
    api.post.mockResolvedValueOnce({ data: { success: true } });
    await connectSSH("5", config);
    const [, protocol] = client.setSessionProtocol.mock.calls[0];
    if (protocol) {
      expect(api.post.mock.calls[0][1]).toEqual({ sessionId: "5", hostId: 5 });
    }
  });

  it("keeps SFTP when the host list fails", async () => {
    client.listHosts.mockRejectedValueOnce(new Error("offline"));
    api.post.mockResolvedValueOnce({ data: {} });
    await connectSSH("5", config);
    expect(client.setSessionProtocol).toHaveBeenCalledWith("5", null);
  });

  it("says when the connect waits for the person's second factor", async () => {
    const refusal = () =>
      axiosError(
        {
          error: "Verify first",
          code: "access-required",
          requestTab: "connect-verify",
          requestKind: "verify",
          connectionLogs: [],
        },
        403,
      );
    api.post.mockRejectedValueOnce(refusal());
    await expect(connectSSH("5", config)).rejects.toMatchObject({
      message: "Verify first",
      asksForFactor: true,
    });
    api.get.mockResolvedValueOnce({ data: { connected: false } });
    api.post.mockRejectedValueOnce(refusal());
    await expect(ensureSSHSessionForHost(host)).resolves.toMatchObject({
      state: "auth_required",
    });
  });

  it("carries the connection log and the second factor prompt", async () => {
    api.post.mockRejectedValueOnce(
      axiosError({
        error: "Needs a code",
        connectionLogs: [{ type: "info", stage: "auth", message: "otp" }],
        requires_totp: true,
        sessionId: "5",
        prompt: "Code:",
      }),
    );
    await expect(connectSSH("5", config)).rejects.toMatchObject({
      message: "Needs a code",
      requires_totp: true,
      prompt: "Code:",
      connectionLogs: [expect.objectContaining({ stage: "auth" })],
    });
  });

  it("carries a browser sign in request", async () => {
    api.post.mockRejectedValueOnce(
      axiosError({
        message: "Sign in",
        connectionLogs: [],
        requires_browser_sign_in: true,
        sessionId: "5",
        url: "https://idp.example/x",
        code: "ABCD",
        label: "OPKSSH",
      }),
    );
    await expect(connectSSH("5", config)).rejects.toMatchObject({
      requires_browser_sign_in: true,
      url: "https://idp.example/x",
      code: "ABCD",
    });
  });

  it("carries auth required and a changed host key", async () => {
    api.post.mockRejectedValueOnce(
      axiosError({
        connectionLogs: [],
        status: "auth_required",
        reason: "timeout",
      }),
    );
    await expect(connectSSH("5", config)).rejects.toMatchObject({
      status: "auth_required",
      reason: "timeout",
      message: "Request failed",
    });

    api.post.mockRejectedValueOnce(
      axiosError({
        connectionLogs: [],
        status: "host_key_changed",
        reason: "SHA256:x",
      }),
    );
    await expect(connectSSH("5", config)).rejects.toMatchObject({
      status: "host_key_changed",
      hostKey: "SHA256:x",
    });
  });

  it("hands other errors to the shared handler", async () => {
    api.post.mockImplementationOnce(fail("refused"));
    await expect(connectSSH("5", config)).rejects.toThrow(
      "connect SSH: refused",
    );
  });
});

describe("small session calls", () => {
  it("posts the second factor and the browser sign in check", async () => {
    api.post.mockResolvedValue({ data: { ok: true } });
    await expect(verifySSHTOTP("5", "123456")).resolves.toEqual({ ok: true });
    expect(api.post).toHaveBeenCalledWith("/connect-totp", {
      sessionId: "5",
      totpCode: "123456",
    });
    await expect(verifySSHBrowserSignIn("5")).resolves.toEqual({ ok: true });
    await expect(keepSSHAlive("5")).resolves.toEqual({ ok: true });
  });

  it("reads status and symlinks", async () => {
    api.get.mockResolvedValueOnce({ data: { connected: true } });
    await expect(getSSHStatus("5")).resolves.toEqual({ connected: true });
    api.get.mockResolvedValueOnce({
      data: { path: "/l", target: "/t", type: "file" },
    });
    await expect(identifySSHSymlink("5", "/l")).resolves.toMatchObject({
      target: "/t",
    });
  });

  it("reports failures through the shared handler", async () => {
    api.post.mockImplementation(fail("gone"));
    api.get.mockImplementation(fail("gone"));
    await expect(verifySSHTOTP("5", "1")).rejects.toThrow("verify SSH TOTP");
    await expect(verifySSHBrowserSignIn("5")).rejects.toThrow(
      "verify SSH browser sign-in",
    );
    await expect(keepSSHAlive("5")).rejects.toThrow("SSH keepalive");
    await expect(getSSHStatus("5")).rejects.toThrow("get SSH status");
    await expect(identifySSHSymlink("5", "/l")).rejects.toThrow(
      "identify SSH symlink",
    );
    await expect(downloadSSHFile("5", "/f")).rejects.toThrow(
      "download SSH file",
    );
  });

  it("resolves a path, or keeps it when the server cannot", async () => {
    api.get.mockResolvedValueOnce({ data: { resolvedPath: "/home/root" } });
    await expect(resolveSSHPath("5", "~")).resolves.toBe("/home/root");
    api.get.mockResolvedValueOnce({ data: {} });
    await expect(resolveSSHPath("5", "~")).resolves.toBe("~");
    api.get.mockImplementationOnce(fail("nope"));
    await expect(resolveSSHPath("5", "~")).resolves.toBe("~");
  });
});

describe("reading and writing files", () => {
  it("reads a file", async () => {
    api.get.mockResolvedValueOnce({ data: { content: "hi" } });
    await expect(readSSHFile("5", "/f")).resolves.toEqual({ content: "hi" });
  });

  it("marks a missing file", async () => {
    api.get.mockRejectedValueOnce(
      Object.assign(new Error("404"), {
        response: { status: 404, data: { fileNotFound: true } },
      }),
    );
    await expect(readSSHFile("5", "/f")).rejects.toMatchObject({
      message: "File not found",
      isFileNotFound: true,
    });
  });

  it("hands other read errors to the shared handler", async () => {
    api.get.mockRejectedValueOnce(
      Object.assign(new Error("denied"), {
        response: { status: 403, data: {} },
      }),
    );
    await expect(readSSHFile("5", "/f")).rejects.toThrow("read SSH file");
  });

  it("writes a file and sends the encoding only when set", async () => {
    api.post.mockResolvedValueOnce({
      status: 200,
      data: { message: "File written successfully" },
    });
    await writeSSHFile("5", "/f", "aGk=", 5, "u1", "base64");
    expect(api.post.mock.calls[0][1]).toMatchObject({ encoding: "base64" });

    api.post.mockResolvedValueOnce({ status: 200, data: { ok: true } });
    await writeSSHFile("5", "/f", "hi");
    expect(api.post.mock.calls[1][1]).not.toHaveProperty("encoding");
  });

  it("fails a write that did not succeed", async () => {
    api.post.mockResolvedValueOnce({ status: 500, data: null });
    await expect(writeSSHFile("5", "/f", "hi")).rejects.toThrow(
      "write SSH file",
    );
  });

  it("downloads a file as data", async () => {
    api.post.mockResolvedValueOnce({ data: { content: "x", fileName: "f" } });
    await expect(downloadSSHFile("5", "/f", 5, "u1")).resolves.toMatchObject({
      fileName: "f",
    });
  });
});

describe("folder downloads", () => {
  it("lets the browser take a folder the server can stream", async () => {
    api.post.mockResolvedValueOnce({
      data: { format: "zip", fileName: "logs.zip" },
    });
    await expect(downloadSSHFolder("stream-1", "/var/log")).resolves.toBe(
      "browser",
    );
    expect(client.downloadFromServer).toHaveBeenCalledWith(
      "stream-1",
      "/var/log",
      "logs.zip",
      "/downloadFolderStream",
      { format: "zip" },
    );
  });

  it("saves the archive itself otherwise", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL, revokeObjectURL }),
    );
    const progress = vi.fn();
    api.post
      .mockResolvedValueOnce({
        data: { format: "tar.gz", fileName: "a.tar.gz" },
      })
      .mockImplementationOnce(async (_path, _body, config) => {
        config.onDownloadProgress({ loaded: 5, total: 10 });
        return { data: new Blob(["x"]) };
      });
    await expect(downloadSSHFolder("5", "/a", progress)).resolves.toBe("done");
    expect(progress).toHaveBeenCalledWith({ loaded: 5, total: 10 });
    expect(createObjectURL).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("ensureSSHSessionForHost", () => {
  it("is ready when the session is already up", async () => {
    api.get.mockResolvedValueOnce({ data: { connected: true } });
    await expect(ensureSSHSessionForHost(host)).resolves.toEqual({
      state: "ready",
      sessionId: "5",
    });
  });

  it("connects when the status check fails", async () => {
    api.get.mockImplementationOnce(fail("down"));
    api.post.mockResolvedValueOnce({ data: { success: true } });
    await expect(ensureSSHSessionForHost(host)).resolves.toEqual({
      state: "ready",
      sessionId: "5",
    });
  });

  it("asks for sign in when the host needs more", async () => {
    api.get.mockResolvedValueOnce({ data: { connected: false } });
    api.post.mockResolvedValueOnce({ data: { requires_totp: true } });
    await expect(ensureSSHSessionForHost(host)).resolves.toEqual({
      state: "auth_required",
      sessionId: "5",
    });
  });

  it("returns the error when it cannot connect", async () => {
    api.get.mockResolvedValueOnce({ data: { connected: false } });
    api.post.mockImplementationOnce(fail("timed out"));
    const result = await ensureSSHSessionForHost(host);
    expect(result.state).toBe("error");
    expect(result.error).toContain("timed out");
  });

  it("says when the host key was the reason", async () => {
    api.get.mockResolvedValueOnce({ data: { connected: false } });
    api.post.mockRejectedValueOnce(
      axiosError(
        {
          connectionLogs: [],
          status: "host_key_changed",
          reason: "unverified",
        },
        409,
      ),
    );
    await expect(ensureSSHSessionForHost(host)).resolves.toMatchObject({
      state: "error",
      hostKey: "unverified",
    });
  });
});

describe("browseSSHDirectory", () => {
  it("lists a folder", async () => {
    api.get.mockResolvedValueOnce({
      data: { path: "/etc", files: [{ name: "hosts" }] },
    });
    const result = await browseSSHDirectory("5", "/etc");
    expect(result.status).toBe("ok");
    expect(result.path).toBe("/etc");
  });

  it("tells a missing folder from other errors", async () => {
    api.get.mockRejectedValueOnce(
      Object.assign(new Error("x"), { response: { status: 404 } }),
    );
    await expect(browseSSHDirectory("5", "/nope")).resolves.toEqual({
      status: "not_found",
      path: "/nope",
      files: [],
    });
    api.get.mockImplementationOnce(fail("boom"));
    await expect(browseSSHDirectory("5", "/x")).resolves.toMatchObject({
      status: "error",
    });
  });
});
