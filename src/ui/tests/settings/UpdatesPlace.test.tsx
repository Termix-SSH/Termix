import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const getChannelReleases = vi.fn();
const getPlugins = vi.fn();

vi.mock("@/api/system-status-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUpdateChannel: async () => ({ channel: "stable", runningBeta: false }),
  getChannelReleases: () => getChannelReleases(),
}));
vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlugins: () => getPlugins(),
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import UpdatesPlace from "@/settings/server/UpdatesPlace";

const FAILED = "settings.updates.couldNotCheck";
const NONE = "settings.updates.noRelease";

describe("the newest releases in Settings, Updates", () => {
  beforeEach(() => {
    getChannelReleases.mockReset();
    getPlugins.mockReset();
    getPlugins.mockResolvedValue([]);
  });

  it("says it could not check while the server is offline", async () => {
    getChannelReleases.mockResolvedValue({
      stable: null,
      beta: null,
      checked: false,
    });
    render(<UpdatesPlace />);
    expect(await screen.findAllByText(FAILED)).toHaveLength(2);
    expect(screen.queryByText(NONE)).toBeNull();
  });

  it("says the same when the call fails", async () => {
    getChannelReleases.mockRejectedValue(new Error("down"));
    render(<UpdatesPlace />);
    expect(await screen.findAllByText(FAILED)).toHaveLength(2);
  });

  it("says nothing before the answer, then that there is no release", async () => {
    let answer = (_value: object) => {};
    getChannelReleases.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    render(<UpdatesPlace />);
    expect(screen.queryByText(NONE)).toBeNull();
    answer({ stable: null, beta: null, checked: true });
    await waitFor(() => expect(screen.getAllByText(NONE)).toHaveLength(2));
  });

  it("gives search one row for each setting", async () => {
    const release = {
      version: "27.1.0",
      publishedAt: "2027-01-01T00:00:00Z",
      url: "https://example.com",
    };
    getChannelReleases.mockResolvedValue({ stable: release, beta: release });
    getPlugins.mockResolvedValue(
      ["one", "two"].map((id) => ({
        id,
        name: id,
        version: "1.0.0",
        channel: "beta",
      })),
    );
    const { container } = render(<UpdatesPlace />);
    expect(await screen.findAllByText("v1.0.0")).toHaveLength(2);
    expect(screen.getAllByText("v27.1.0")).toHaveLength(2);
    const ids = [...container.querySelectorAll("[data-setting]")].map(
      (row) => (row as HTMLElement).dataset.setting,
    );
    expect(ids.sort()).toEqual([
      "updates.betas",
      "updates.feedback",
      "updates.pluginBetas",
      "updates.releases",
    ]);
  });
});
