import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { parseHostLink } from "@/types/host-link";
import type { Host } from "@/types/ui-types";

const toDataURL = vi.hoisted(() =>
  vi.fn(async (_text: string) => "data:image/png;base64,QR"),
);
vi.mock("qrcode", () => ({ default: { toDataURL } }));

import { HostLinkDialog } from "@/hosts/link/HostLinkDialog";

afterEach(cleanup);

const host = {
  id: "1",
  name: "one",
  ip: "one.lan",
  port: 22,
  username: "root",
  password: "hunter2-secret",
  tags: ["prod"],
} as unknown as Host;

describe("HostLinkDialog", () => {
  it("draws the code for the web link and for the app link", async () => {
    render(<HostLinkDialog host={host} onClose={vi.fn()} />);
    const value = () => screen.getByRole<HTMLInputElement>("textbox").value;
    await waitFor(() => expect(screen.getByRole("img")).toBeTruthy());
    expect(value()).toContain(`${window.location.origin}`);
    expect(value()).toContain("/#add-host&v=1&");
    expect(toDataURL).toHaveBeenLastCalledWith(value(), expect.anything());

    fireEvent.click(
      screen.getByRole("radio", { name: /hostLinkDialog\.app|termix app/i }),
    );
    await waitFor(() =>
      expect(value().startsWith("termix://add-host#")).toBe(true),
    );
    await waitFor(() =>
      expect(toDataURL).toHaveBeenLastCalledWith(value(), expect.anything()),
    );
    expect(parseHostLink(value())?.address).toBe("one.lan");
    for (const [text] of toDataURL.mock.calls) {
      expect(text).not.toContain("hunter2");
    }
  });
});
