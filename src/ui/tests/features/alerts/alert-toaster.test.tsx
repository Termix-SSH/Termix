import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCurrentUser: () => ({ userId: "me", username: "me", isAdmin: true }),
  usePluginApi: () => ({}),
  useSettings: () => ({ values: {} }),
  useTabs: () => ({}),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { AlertToaster } from "@/features/alerts/AlertToaster";
import type { AlertsStore } from "@/features/alerts/store";
import type { AlertItem } from "../../../../types/alerts/types.js";

it("does not pop a change up to the admin who made it", () => {
  let arrive: (item: AlertItem, isNew: boolean) => void = () => {};
  const store = {
    onItem: (listener: typeof arrive) => {
      arrive = listener;
      return () => {};
    },
  } as unknown as AlertsStore;
  render(<AlertToaster store={store} viewId="alerts" />);
  const change = (sourceId: string) =>
    ({
      id: 1,
      severity: "warning",
      category: "termix.admin-change",
      title: "Security change on this server",
      context: { sourceId },
    }) as unknown as AlertItem;

  arrive(change("me"), true);
  expect(toast.warning).not.toHaveBeenCalled();
  arrive(change("someone else"), true);
  expect(toast.warning).toHaveBeenCalledOnce();
});
