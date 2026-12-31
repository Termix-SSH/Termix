import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteLoginPrompt } from "@/features/remote-desktop/RemoteLoginPrompt";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

const prompt = (withDomain: boolean) =>
  render(
    <RemoteLoginPrompt
      host="box"
      withDomain={withDomain}
      onSubmit={() => {}}
      onCancel={() => {}}
    />,
  );

describe("the remote desktop login prompt", () => {
  it("asks RDP for a domain", () => {
    prompt(true);
    expect(screen.getByLabelText("hosts.guac.domain")).toBeTruthy();
  });

  it("does not ask other protocols for one", () => {
    prompt(false);
    expect(screen.queryByLabelText("hosts.guac.domain")).toBeNull();
    expect(screen.getByLabelText("hosts.guac.password")).toBeTruthy();
  });
});
