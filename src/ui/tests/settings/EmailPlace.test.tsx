import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const m = vi.hoisted(() => ({ send: vi.fn(), success: vi.fn() }));
vi.mock("@/api/mail-api", () => ({ sendTestMail: m.send }));
vi.mock("@/api/auth-api", async (original) => ({
  ...(await original<object>()),
  getUserInfo: async () => ({ email: "me@example.com" }),
}));
vi.mock("@/api/private-endpoints-api", () => ({
  getNotificationPrivateEndpoints: async () => [],
  setNotificationPrivateEndpoints: vi.fn(),
}));
vi.mock("@/settings/PlaceFields", () => ({
  PlaceFields: ({ extras }: { extras: Record<string, ExtraRows> }) =>
    Object.values(extras).map((rows, at) => <div key={at}>{rows.plain}</div>),
}));
vi.mock("sonner", () => ({ toast: { success: m.success, error: vi.fn() } }));
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import type { ExtraRows } from "@/settings/FeatureFields";
import EmailPlace from "@/settings/server/EmailPlace";

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the test email", () => {
  it("goes to the admin's own address unless they type another", async () => {
    m.send.mockResolvedValue({ success: true });
    render(<EmailPlace />);
    await screen.findByDisplayValue("me@example.com");
    fireEvent.click(screen.getByText("settings.email.testSend"));
    await waitFor(() => expect(m.success).toHaveBeenCalled());
    expect(m.send).toHaveBeenCalledWith("me@example.com");
  });

  it("shows what the mail server said", async () => {
    m.send.mockResolvedValue({ success: false, error: "535 Bad login" });
    render(<EmailPlace />);
    await screen.findByDisplayValue("me@example.com");
    fireEvent.click(screen.getByText("settings.email.testSend"));
    expect(await screen.findByText("535 Bad login")).toBeTruthy();
    expect(m.success).not.toHaveBeenCalled();
  });
});
