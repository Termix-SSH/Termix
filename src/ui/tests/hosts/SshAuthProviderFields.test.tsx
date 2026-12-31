import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { getPluginHostSettings } from "@/api/plugins-api";

const update = vi.fn(async () => {});
let setValue: ((key: string, value: unknown) => void) | null = null;

// The same function every time, like the real one.
const t = vi.hoisted(() => (key: string) => key);

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t }),
}));
vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPluginHostSettings: vi.fn(async () => ({})),
  updatePluginHostSettings: (...args: unknown[]) => update(...(args as [])),
}));
vi.mock("@/settings/SettingsFields", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SettingsFieldRow: (props: {
    setValue: (key: string, value: unknown) => void;
  }) => {
    setValue = props.setValue;
    return null;
  },
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { SshAuthProviderFields } from "@/hosts/SshAuthProviderFields";

const fields = [
  { key: "a", type: "text" },
  { key: "b", type: "text" },
] as never;

describe("SshAuthProviderFields", () => {
  afterEach(() => {
    vi.useRealTimers();
    update.mockClear();
  });

  it("saves every field changed in one burst", async () => {
    vi.useFakeTimers();
    render(<SshAuthProviderFields pluginId="p" hostId={7} fields={fields} />);
    act(() => {
      setValue!("a", "1");
      setValue!("b", "2");
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith("p", 7, { a: "1", b: "2" });
  });

  it("saves a pending change when it closes", () => {
    vi.useFakeTimers();
    const view = render(
      <SshAuthProviderFields pluginId="p" hostId={7} fields={fields} />,
    );
    act(() => setValue!("a", "x"));
    view.unmount();
    expect(update).toHaveBeenCalledWith("p", 7, { a: "x" });
  });
});

it("says when the settings could not load or save", async () => {
  vi.mocked(getPluginHostSettings).mockRejectedValueOnce(new Error("offline"));
  update.mockRejectedValueOnce(new Error("offline"));
  const view = render(
    <SshAuthProviderFields pluginId="p" hostId={7} fields={fields} />,
  );
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      "settings.pluginSettingsLoadFailed",
    ),
  );
  act(() => setValue!("a", "x"));
  view.unmount();
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      "settings.pluginSettingsSaveFailed",
    ),
  );
});
