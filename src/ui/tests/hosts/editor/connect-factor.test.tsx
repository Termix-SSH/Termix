import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostFormState } from "@/hosts/editor/use-host-form";

const api = vi.hoisted(() => ({ getLoginRules: vi.fn() }));
vi.mock("@/api/login-security-api", () => api);
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { ConnectFactorSwitch } from "@/hosts/editor/connect-factor";

let form: { pluginSettings: Record<string, Record<string, unknown>> };
function Harness() {
  const [value, setValue] = useState({
    pluginSettings: { docker: { enableDocker: true } },
  } as typeof form);
  form = value;
  return (
    <ConnectFactorSwitch
      state={
        {
          form: value,
          updateForm: (change: (current: unknown) => object) =>
            setValue((current) => ({ ...current, ...change(current) })),
        } as unknown as HostFormState
      }
    />
  );
}

afterEach(cleanup);

describe("ConnectFactorSwitch", () => {
  it.each(["off", "all"])("is hidden while the rule is %s", async (rule) => {
    api.getLoginRules.mockResolvedValue({ connectFactor: rule });
    const { container } = render(<Harness />);
    await waitFor(() => expect(api.getLoginRules).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.textContent).toBe("");
  });

  it("marks the host and keeps the other settings", async () => {
    api.getLoginRules.mockResolvedValue({ connectFactor: "marked" });
    render(<Harness />);
    fireEvent.click(await screen.findByRole("switch"));
    expect(form.pluginSettings).toEqual({
      docker: { enableDocker: true },
      "login-security": { requireConnectFactor: true },
    });
  });
});
