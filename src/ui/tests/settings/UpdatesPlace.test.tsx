import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const getChannelReleases = vi.fn();

vi.mock("@/api/system-status-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUpdateChannel: async () => ({ channel: "stable", runningBeta: false }),
  getChannelReleases: () => getChannelReleases(),
}));
vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlugins: async () => [],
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
});
