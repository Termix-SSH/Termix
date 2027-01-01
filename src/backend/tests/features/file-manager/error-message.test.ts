import { describe, expect, it, vi } from "vitest";
import { sendRemoteFailure } from "../../../features/file-manager/error-message.js";

function fakeRes(headersSent = false) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { headersSent, status }, status, json };
}

describe("sendRemoteFailure", () => {
  it("answers a plain 500 with no error text", () => {
    const { res, status, json } = fakeRes();
    sendRemoteFailure(res, "Write failed", new Error("/srv/secret/path broke"));
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({ error: "Write failed" });
  });

  it.each([
    [2, 404, "Write failed: No such file"],
    ["ENOENT", 404, "Write failed: No such file"],
    [3, 403, "Write failed: Permission denied"],
    ["EACCES", 403, "Write failed: Permission denied"],
  ])("maps remote code %j to %i", (code, expected, error) => {
    const { res, status, json } = fakeRes();
    sendRemoteFailure(
      res,
      "Write failed",
      Object.assign(new Error("x"), { code }),
    );
    expect(status).toHaveBeenCalledWith(expected);
    expect(json).toHaveBeenCalledWith({ error });
  });

  it("says when the host is full", () => {
    const { res, status, json } = fakeRes();
    sendRemoteFailure(
      res,
      "Upload failed",
      Object.assign(new Error("x"), { code: "ENOSPC" }),
    );
    expect(status).toHaveBeenCalledWith(422);
    expect(json).toHaveBeenCalledWith({
      error: "Upload failed: No space left on the host",
      code: "no_space",
    });
  });

  it("does nothing once headers are out", () => {
    const { res, status } = fakeRes(true);
    sendRemoteFailure(res, "Write failed", new Error("x"));
    expect(status).not.toHaveBeenCalled();
  });
});
