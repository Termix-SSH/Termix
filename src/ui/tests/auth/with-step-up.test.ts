import { beforeEach, describe, expect, it, vi } from "vitest";

const requestStepUp = vi.hoisted(() => vi.fn());
vi.mock("@/auth/step-up", () => ({ requestStepUp }));

import { ApiError } from "@/api/client";
import { withStepUp } from "@/auth/with-step-up";

const refused = new ApiError("Confirm first", 403, "STEP_UP_REQUIRED");

beforeEach(() => requestStepUp.mockReset());

describe("withStepUp", () => {
  it("sends again once the person proved the factor", async () => {
    requestStepUp.mockResolvedValue(true);
    const send = vi.fn().mockRejectedValueOnce(refused).mockResolvedValue("ok");
    expect(await withStepUp(send)).toBe("ok");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("reads the code from a plain answer too", async () => {
    requestStepUp.mockResolvedValue(true);
    const answer = { response: { data: { code: "STEP_UP_REQUIRED" } } };
    const send = vi.fn().mockRejectedValueOnce(answer).mockResolvedValue("ok");
    expect(await withStepUp(send)).toBe("ok");
  });

  it("gives the refusal back when they close the prompt", async () => {
    requestStepUp.mockResolvedValue(false);
    const send = vi.fn().mockRejectedValue(refused);
    await expect(withStepUp(send)).rejects.toBe(refused);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for other faults", async () => {
    const send = vi.fn().mockRejectedValue(new Error("down"));
    await expect(withStepUp(send)).rejects.toThrow("down");
    expect(requestStepUp).not.toHaveBeenCalled();
  });
});
