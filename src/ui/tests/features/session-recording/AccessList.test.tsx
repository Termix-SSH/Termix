import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const listAccess = vi.hoisted(() => vi.fn());
vi.mock("@/features/session-recording/recordings-api", () => ({ listAccess }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ language: "en-US", t: (key: string) => key }),
}));

import { AccessList } from "@/features/session-recording/AccessList";

afterEach(cleanup);

describe("who opened a recording", () => {
  it("says when nobody did, and when it can't be read", async () => {
    listAccess.mockResolvedValueOnce([]);
    render(<AccessList id={7} onClose={() => {}} />);
    expect(await screen.findByText("access.nobody")).toBeTruthy();
    cleanup();
    listAccess.mockRejectedValueOnce(new Error("no"));
    render(<AccessList id={7} onClose={() => {}} />);
    expect(await screen.findByText("list.loadFailed")).toBeTruthy();
  });
});
